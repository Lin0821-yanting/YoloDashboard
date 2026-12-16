import threading
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np

from app.config import BASE_DIR
from app.rules.base import Detection


@lru_cache(maxsize=1)
def get_compute_device_info() -> Dict[str, Any]:
    """Return cached PyTorch compute device capabilities for health & UI diagnostics."""
    try:
        import torch

        cuda_ok = bool(torch.cuda.is_available())
        device_name = str(torch.cuda.get_device_name(0)) if cuda_ok else "CPU"
        return {
            "device": "cuda:0" if cuda_ok else "cpu",
            "device_name": device_name,
            "cuda_available": cuda_ok,
            "torch_version": str(torch.__version__),
            "warning": None
            if cuda_ok
            else "目前安裝為 CPU 版 PyTorch，推論較慢；建議啟用跳幀 / 較小解析度，或安裝 CUDA 版 PyTorch 使用 GPU 加速。",
        }
    except Exception as exc:
        return {
            "device": "cpu",
            "device_name": "CPU",
            "cuda_available": False,
            "torch_version": "unknown",
            "warning": f"無法偵測 GPU ({exc})，目前使用 CPU。",
        }


class YoloInferenceEngine:
    """Thread-safe wrapper around Ultralytics YOLO models with tracking support."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._models: Dict[str, object] = {}
        self._session_locks: Dict[str, threading.Lock] = {}

    @staticmethod
    def resolve_path(model_path: str) -> str:
        raw = model_path.strip()
        p = Path(raw)
        if p.exists():
            return str(p)
        for candidate in (BASE_DIR / raw, BASE_DIR / "backend" / raw, Path.home() / raw):
            if candidate.exists():
                return str(candidate)
        return raw

    @staticmethod
    def _slot_key(resolved_path: str, session_key: Optional[str] = None) -> str:
        return f"{session_key}::{resolved_path}" if session_key else resolved_path

    def get_model(self, model_path: str, session_key: Optional[str] = None):
        path = self.resolve_path(model_path)
        slot = self._slot_key(path, session_key)
        with self._lock:
            if slot not in self._models:
                from ultralytics import YOLO

                if not Path(path).exists() and not path.endswith(".pt"):
                    raise FileNotFoundError(f"Model file not found: {path}")
                self._models[slot] = YOLO(path)
                self._session_locks[slot] = threading.Lock()
            return self._models[slot]

    def release_session(self, session_key: str) -> None:
        """Free isolated YOLO predictor/tracker instances once a run/quick session finishes."""
        prefix = f"{session_key}::"
        with self._lock:
            for k in [key for key in self._models.keys() if key.startswith(prefix)]:
                self._models.pop(k, None)
                self._session_locks.pop(k, None)

    def inspect_model(self, model_path: str, load_if_missing: bool = False) -> Dict[str, Any]:
        resolved = self.resolve_path(model_path)
        p = Path(resolved)
        exists_local = p.exists() and p.is_file()
        is_preset = model_path.strip().lower().endswith(".pt") and "/" not in model_path and "\\" not in model_path
        size_mb = round(p.stat().st_size / (1024 * 1024), 2) if exists_local else None

        info: Dict[str, Any] = {
            "model_path": model_path,
            "resolved_path": resolved,
            "exists_local": exists_local,
            "is_preset": is_preset,
            "size_mb": size_mb,
            "loaded": False,
            "task": "segment" if "-seg" in model_path.lower() else "detect",
            "class_count": 0,
            "classes": [],
        }

        if not exists_local and not (is_preset and load_if_missing):
            return info

        model = self.get_model(resolved)
        names = getattr(model, "names", {}) or {}
        if isinstance(names, dict):
            classes = [{"id": int(k), "name": str(v)} for k, v in sorted(names.items(), key=lambda x: int(x[0]))]
        elif isinstance(names, (list, tuple)):
            classes = [{"id": idx, "name": str(v)} for idx, v in enumerate(names)]
        else:
            classes = []

        info["loaded"] = True
        info["task"] = str(getattr(model, "task", info["task"]))
        info["class_count"] = len(classes)
        info["classes"] = classes
        return info

    def reset_tracker(self, model_path: str, session_key: Optional[str] = None) -> None:
        """Reset Ultralytics predictor/tracker state between videos in a single session."""
        path = self.resolve_path(model_path)
        slot = self._slot_key(path, session_key)
        with self._lock:
            model = self._models.get(slot)
            slot_lock = self._session_locks.get(slot)
        if model is not None:
            if slot_lock:
                with slot_lock:
                    if getattr(model, "predictor", None) is not None:
                        model.predictor = None
            elif getattr(model, "predictor", None) is not None:
                model.predictor = None

    def infer_frame(
        self,
        model_path: str,
        frame: np.ndarray,
        conf: float = 0.25,
        tracker: str = "bytetrack.yaml",
        imgsz: int = 640,
        session_key: Optional[str] = None,
    ) -> List[Detection]:
        resolved = self.resolve_path(model_path)
        slot = self._slot_key(resolved, session_key)
        model = self.get_model(model_path, session_key=session_key)
        slot_lock = self._session_locks.get(slot)
        imgsz_val = max(160, min(1280, int(imgsz or 640)))
        use_track = bool(tracker and tracker.lower() != "none")

        def _predict():
            if use_track:
                try:
                    return model.track(
                        frame,
                        persist=True,
                        conf=conf,
                        imgsz=imgsz_val,
                        tracker=tracker,
                        verbose=False,
                    )
                except Exception:
                    return model.predict(frame, conf=conf, imgsz=imgsz_val, verbose=False)
            return model.predict(frame, conf=conf, imgsz=imgsz_val, verbose=False)

        if slot_lock:
            with slot_lock:
                results = _predict()
        else:
            results = _predict()

        detections: List[Detection] = []
        if not results:
            return detections

        res = results[0]
        names = getattr(res, "names", {}) or getattr(model, "names", {}) or {}
        boxes = getattr(res, "boxes", None)
        if boxes is None or len(boxes) == 0:
            return detections

        xyxy_list = boxes.xyxy.cpu().tolist()
        conf_list = boxes.conf.cpu().tolist()
        cls_list = boxes.cls.cpu().tolist()
        id_list: Optional[List[float]] = (
            boxes.id.cpu().tolist() if getattr(boxes, "id", None) is not None else None
        )

        for i in range(len(xyxy_list)):
            cid = int(cls_list[i])
            cname = str(names.get(cid, cid)) if isinstance(names, dict) else str(cid)
            tid = int(id_list[i]) if id_list is not None else None
            x1, y1, x2, y2 = xyxy_list[i]
            detections.append(
                Detection(
                    cls_id=cid,
                    cls_name=cname,
                    conf=float(conf_list[i]),
                    bbox=(float(x1), float(y1), float(x2), float(y2)),
                    track_id=tid,
                )
            )
        return detections


inference_engine = YoloInferenceEngine()
