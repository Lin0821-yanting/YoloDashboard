import threading
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np

from app.rules.base import Detection


class YoloInferenceEngine:
    """Thread-safe wrapper around Ultralytics YOLO models with tracking support."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._models: Dict[str, object] = {}

    def get_model(self, model_path: str):
        path = str(Path(model_path))
        with self._lock:
            if path not in self._models:
                from ultralytics import YOLO

                if not Path(path).exists() and not path.endswith(".pt"):
                    raise FileNotFoundError(f"Model file not found: {path}")
                self._models[path] = YOLO(path)
            return self._models[path]

    def reset_tracker(self, model_path: str) -> None:
        """Reset Ultralytics predictor/tracker state between videos in a batch."""
        path = str(Path(model_path))
        with self._lock:
            model = self._models.get(path)
            if model is not None and getattr(model, "predictor", None) is not None:
                model.predictor = None

    def infer_frame(
        self,
        model_path: str,
        frame: np.ndarray,
        conf: float = 0.25,
        tracker: str = "bytetrack.yaml",
    ) -> List[Detection]:
        model = self.get_model(model_path)
        use_track = bool(tracker and tracker.lower() != "none")
        if use_track:
            try:
                results = model.track(
                    frame,
                    persist=True,
                    conf=conf,
                    tracker=tracker,
                    verbose=False,
                )
            except Exception:
                results = model.predict(frame, conf=conf, verbose=False)
        else:
            results = model.predict(frame, conf=conf, verbose=False)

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
