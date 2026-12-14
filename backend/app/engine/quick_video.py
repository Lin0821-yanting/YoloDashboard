import asyncio
from collections import deque
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

import cv2
import numpy as np

from app.engine.image_ops import (
    apply_image_pipeline,
    encode_jpeg_b64,
    resolve_model_identifier,
)
from app.engine.inference import inference_engine


class QuickVideoSession:
    """Streams real-time YOLO det/seg + OpenCV preprocessing on an uploaded video or camera."""

    def __init__(
        self,
        session_id: str,
        source: Any,
        filename: str,
        model_name: str,
        conf: float,
        iou: float,
        imgsz: int,
        ops: List[Dict[str, Any]],
        cleanup_path: Optional[Path] = None,
    ) -> None:
        self.session_id = session_id
        self.source = source
        self.filename = filename
        self.model_name = model_name
        self.conf = conf
        self.iou = iou
        self.imgsz = imgsz
        self.ops = ops
        self.cleanup_path = cleanup_path

        self._lock = threading.Lock()
        self._stop_flag = False
        self._paused = False
        self._speed_rate = 1.0
        self._step_budget = 0
        self._history: Deque[Dict[str, Any]] = deque(maxlen=120)
        self._history_cursor = -1

        self._subscribers: Set[Tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()
        self._last_payload: Optional[Dict[str, Any]] = None
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._worker, daemon=True)
        self._thread.start()

    def subscribe(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=24)
        with self._lock:
            self._subscribers.add((loop, q))
            last = self._last_payload
        if last is not None:
            loop.call_soon_threadsafe(self._safe_put, q, last)
        return q

    def unsubscribe(self, loop: asyncio.AbstractEventLoop, q: asyncio.Queue) -> None:
        with self._lock:
            self._subscribers.discard((loop, q))

    @staticmethod
    def _safe_put(q: asyncio.Queue, item: Dict[str, Any]) -> None:
        if q.full():
            try:
                q.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            q.put_nowait(item)
        except asyncio.QueueFull:
            pass

    def _broadcast(self, payload: Dict[str, Any]) -> None:
        with self._lock:
            self._last_payload = payload
            subs = list(self._subscribers)
        for loop, q in subs:
            try:
                loop.call_soon_threadsafe(self._safe_put, q, payload)
            except RuntimeError:
                pass

    def pause(self) -> None:
        with self._lock:
            self._paused = True
        self._broadcast_state()

    def resume(self) -> None:
        with self._lock:
            self._paused = False
            self._history_cursor = -1
        self._broadcast_state()

    def stop(self) -> None:
        with self._lock:
            self._stop_flag = True
            self._paused = False

    def set_speed(self, rate: float) -> None:
        with self._lock:
            self._speed_rate = max(0.25, min(4.0, float(rate)))
        self._broadcast_state()

    def update_config(
        self,
        ops: Optional[List[Dict[str, Any]]] = None,
        conf: Optional[float] = None,
        iou: Optional[float] = None,
        imgsz: Optional[int] = None,
    ) -> None:
        with self._lock:
            if ops is not None:
                self.ops = ops
            if conf is not None:
                self.conf = float(conf)
            if iou is not None:
                self.iou = float(iou)
            if imgsz is not None:
                self.imgsz = int(imgsz)
            snap = self._current_paused_snapshot()
        if snap is not None:
            self._replay_snapshot(snap)

    def step(self, delta: int = 1) -> None:
        with self._lock:
            self._paused = True
            if delta < 0:
                if not self._history:
                    return
                if self._history_cursor == -1:
                    self._history_cursor = max(0, len(self._history) - 2)
                else:
                    self._history_cursor = max(0, self._history_cursor + delta)
                snap = self._history[self._history_cursor]
            else:
                if self._history_cursor != -1 and self._history_cursor < len(self._history) - 1:
                    self._history_cursor += 1
                    snap = self._history[self._history_cursor]
                else:
                    self._history_cursor = -1
                    self._step_budget += 1
                    snap = None
        if snap is not None:
            self._replay_snapshot(snap)

    def _current_paused_snapshot(self) -> Optional[Dict[str, Any]]:
        if not self._paused or not self._history:
            return None
        if self._history_cursor == -1:
            return self._history[-1]
        return self._history[self._history_cursor]

    def _broadcast_state(self) -> None:
        with self._lock:
            last = dict(self._last_payload) if self._last_payload else None
            paused = self._paused
            speed = self._speed_rate
        if last is not None:
            last["paused"] = paused
            last["speed_rate"] = speed
            self._broadcast(last)

    def _infer_single_frame(self, model: Any, raw_frame: np.ndarray) -> Dict[str, Any]:
        with self._lock:
            ops = list(self.ops)
            conf = self.conf
            iou = self.iou
            imgsz = self.imgsz
            model_name = self.model_name

        t0 = time.perf_counter()
        processed_bgr = apply_image_pipeline(raw_frame, ops)
        t_proc = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        results = model.predict(processed_bgr, conf=conf, iou=iou, imgsz=imgsz, verbose=False)
        t_infer = (time.perf_counter() - t1) * 1000.0

        detections: List[Dict[str, Any]] = []
        class_counts: Dict[str, int] = {}
        task_detected = "seg" if "-seg" in model_name.lower() else "det"
        annotated_bgr = processed_bgr.copy()

        if results:
            res = results[0]
            annotated_bgr = res.plot()
            names = getattr(res, "names", {}) or getattr(model, "names", {}) or {}
            boxes = getattr(res, "boxes", None)
            masks = getattr(res, "masks", None)
            if masks is not None:
                task_detected = "seg"

            if boxes is not None and len(boxes) > 0:
                xyxy_list = boxes.xyxy.cpu().tolist()
                conf_list = boxes.conf.cpu().tolist()
                cls_list = boxes.cls.cpu().tolist()
                mask_polys = masks.xy if masks is not None and getattr(masks, "xy", None) is not None else None

                for i in range(len(xyxy_list)):
                    cid = int(cls_list[i])
                    cname = str(names.get(cid, cid)) if isinstance(names, dict) else str(cid)
                    class_counts[cname] = class_counts.get(cname, 0) + 1
                    item: Dict[str, Any] = {
                        "index": i + 1,
                        "cls_id": cid,
                        "cls_name": cname,
                        "conf": round(float(conf_list[i]), 4),
                        "bbox": [round(float(v), 1) for v in xyxy_list[i]],
                        "has_mask": False,
                        "mask_area_px": None,
                    }
                    if mask_polys is not None and i < len(mask_polys):
                        poly = mask_polys[i]
                        if len(poly) >= 3:
                            item["has_mask"] = True
                            item["mask_area_px"] = round(float(cv2.contourArea(poly.astype(np.float32))), 1)
                    detections.append(item)

        return {
            "task": task_detected,
            "preprocess_ms": round(t_proc, 1),
            "inference_ms": round(t_infer, 1),
            "detection_count": len(detections),
            "class_counts": class_counts,
            "detections": detections,
            "original_jpeg_b64": encode_jpeg_b64(raw_frame, quality=72),
            "preprocessed_jpeg_b64": encode_jpeg_b64(processed_bgr, quality=75),
            "annotated_jpeg_b64": encode_jpeg_b64(annotated_bgr, quality=78),
        }

    def _replay_snapshot(self, snap: Dict[str, Any]) -> None:
        resolved = resolve_model_identifier(self.model_name)
        model = inference_engine.get_model(resolved)
        res = self._infer_single_frame(model, snap["raw_frame"])
        with self._lock:
            paused = self._paused
            speed = self._speed_rate
        payload = {
            "type": "frame",
            "session_id": self.session_id,
            "filename": self.filename,
            "model_used": self.model_name,
            "frame_idx": snap["frame_idx"],
            "total_frames": snap["total_frames"],
            "fps": snap["fps"],
            "actual_fps": snap["actual_fps"],
            "width": snap["width"],
            "height": snap["height"],
            "paused": paused,
            "speed_rate": speed,
            **res,
        }
        self._broadcast(payload)

    def _worker(self) -> None:
        cap = None
        try:
            resolved = resolve_model_identifier(self.model_name)
            model = inference_engine.get_model(resolved)

            cap = cv2.VideoCapture(self.source)
            if not cap.isOpened():
                raise RuntimeError(f"無法開啟影片來源: {self.filename}")

            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            if fps <= 0.1 or fps > 120.0:
                fps = 30.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            frame_idx = 0
            ema_fps = fps

            while not self._stop_flag:
                while True:
                    with self._lock:
                        stop = self._stop_flag
                        paused = self._paused
                        if not paused or self._step_budget > 0:
                            if paused and self._step_budget > 0:
                                self._step_budget -= 1
                            break
                    if stop:
                        break
                    time.sleep(0.04)

                if self._stop_flag:
                    break

                t_start = time.perf_counter()
                ok, frame = cap.read()
                if not ok or frame is None:
                    break

                h, w = frame.shape[:2]
                res = self._infer_single_frame(model, frame)
                elapsed = max(1e-4, time.perf_counter() - t_start)
                ema_fps = 0.8 * ema_fps + 0.2 * (1.0 / elapsed)

                with self._lock:
                    paused_now = self._paused
                    speed_rate = self._speed_rate
                    self._history.append(
                        {
                            "frame_idx": frame_idx,
                            "total_frames": total_frames,
                            "fps": fps,
                            "actual_fps": round(ema_fps, 1),
                            "width": w,
                            "height": h,
                            "raw_frame": frame,
                        }
                    )
                    self._history_cursor = -1

                payload = {
                    "type": "frame",
                    "session_id": self.session_id,
                    "filename": self.filename,
                    "model_used": self.model_name,
                    "frame_idx": frame_idx,
                    "total_frames": total_frames,
                    "fps": fps,
                    "actual_fps": round(ema_fps, 1),
                    "width": w,
                    "height": h,
                    "paused": paused_now,
                    "speed_rate": speed_rate,
                    **res,
                }
                self._broadcast(payload)

                if not paused_now and speed_rate < 1.0:
                    target_dt = (1.0 / fps) / speed_rate
                    remain = target_dt - elapsed
                    if remain > 0:
                        time.sleep(min(remain, 0.5))

                frame_idx += 1

            status = "stopped" if self._stop_flag else "completed"
            self._broadcast(
                {
                    "type": "status",
                    "session_id": self.session_id,
                    "status": status,
                }
            )
        except Exception as exc:
            self._broadcast(
                {
                    "type": "error",
                    "session_id": self.session_id,
                    "status": "failed",
                    "message": f"{type(exc).__name__}: {exc}",
                }
            )
        finally:
            if cap is not None:
                cap.release()
            if self.cleanup_path and self.cleanup_path.exists():
                try:
                    self.cleanup_path.unlink()
                except Exception:
                    pass


class QuickVideoManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, QuickVideoSession] = {}

    def start_session(
        self,
        source: Any,
        filename: str,
        model_name: str,
        conf: float,
        iou: float,
        imgsz: int,
        ops: List[Dict[str, Any]],
        cleanup_path: Optional[Path] = None,
    ) -> QuickVideoSession:
        sid = str(uuid.uuid4())
        sess = QuickVideoSession(
            session_id=sid,
            source=source,
            filename=filename,
            model_name=model_name,
            conf=conf,
            iou=iou,
            imgsz=imgsz,
            ops=ops,
            cleanup_path=cleanup_path,
        )
        with self._lock:
            self._sessions[sid] = sess
        sess.start()
        return sess

    def get(self, session_id: str) -> Optional[QuickVideoSession]:
        with self._lock:
            return self._sessions.get(session_id)


quick_video_manager = QuickVideoManager()
