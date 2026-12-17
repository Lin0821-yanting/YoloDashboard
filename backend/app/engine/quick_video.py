import asyncio
from collections import deque
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

import cv2
import numpy as np

import app.config as app_config
from app.engine.image_ops import (
    apply_image_pipeline,
    encode_jpeg_b64,
    extract_detections_from_result,
    resolve_model_identifier,
)
from app.engine.inference import inference_engine
from app.engine.video_codec import transcode_to_h264


class QuickVideoSession:
    """Streams real-time YOLO det/seg + OpenCV preprocessing and records full MP4 output."""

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
        uploaded_path: Optional[Path] = None,
    ) -> None:
        self.session_id = session_id
        self.source = source
        self.filename = filename
        self.model_name = model_name
        self.conf = conf
        self.iou = iou
        self.imgsz = imgsz
        self.ops = ops
        self.uploaded_path = uploaded_path

        app_config.ensure_directories()
        self.annotated_mp4_path = app_config.EXPORTS_DIR / f"quick_{session_id}_annotated.mp4"
        self.preprocessed_mp4_path = app_config.EXPORTS_DIR / f"quick_{session_id}_preprocessed.mp4"
        self._annotated_raw_path = app_config.EXPORTS_DIR / f"quick_{session_id}_annotated.raw.mp4"
        self._preprocessed_raw_path = app_config.EXPORTS_DIR / f"quick_{session_id}_preprocessed.raw.mp4"

        self._lock = threading.Lock()
        self._replay_cap_lock = threading.Lock()
        self._replay_caps: Dict[str, Tuple[cv2.VideoCapture, int]] = {}

        self._stop_flag = False
        self._paused = False
        self._speed_rate = 1.0
        self._step_budget = 0
        self._status = "starting"
        self._error_message: Optional[str] = None

        self._history: Deque[Dict[str, Any]] = deque(maxlen=120)
        self._history_cursor = -1

        self.fps: float = 30.0
        self.width: int = 0
        self.height: int = 0
        self.total_frames: int = 0
        self.frame_records: List[Dict[str, Any]] = []
        self.total_detections: int = 0
        self.total_class_counts: Dict[str, int] = {}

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
            self._status = "paused"
        self._broadcast_state()

    def resume(self) -> None:
        with self._lock:
            self._paused = False
            self._history_cursor = -1
            self._status = "running"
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
            threading.Thread(target=self._replay_snapshot, args=(snap,), daemon=True).start()

    def step(self, delta: int = 1) -> None:
        with self._lock:
            self._paused = True
            self._status = "paused"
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
            threading.Thread(target=self._replay_snapshot, args=(snap,), daemon=True).start()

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
        if last is not None and last.get("type") == "frame":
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

        annotated_bgr, detections, class_counts, task_detected = extract_detections_from_result(
            results, model, processed_bgr, model_name
        )

        return {
            "task": task_detected,
            "preprocess_ms": round(t_proc, 1),
            "inference_ms": round(t_infer, 1),
            "detection_count": len(detections),
            "class_counts": class_counts,
            "detections": detections,
            "preprocessed_bgr": processed_bgr,
            "annotated_bgr": annotated_bgr,
            "original_jpeg_b64": encode_jpeg_b64(raw_frame, quality=72),
            "preprocessed_jpeg_b64": encode_jpeg_b64(processed_bgr, quality=75),
            "annotated_jpeg_b64": encode_jpeg_b64(annotated_bgr, quality=78),
        }

    def _replay_snapshot(self, snap: Dict[str, Any]) -> None:
        resolved = resolve_model_identifier(self.model_name)
        model = inference_engine.get_model(resolved, session_key=f"quick:{self.session_id}")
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
            "elapsed_sec": snap.get("elapsed_sec", 0.0),
            "eta_sec": snap.get("eta_sec"),
            "progress_pct": snap.get("progress_pct", 0.0),
            "width": snap["width"],
            "height": snap["height"],
            "paused": paused,
            "speed_rate": speed,
            "task": res["task"],
            "preprocess_ms": res["preprocess_ms"],
            "inference_ms": res["inference_ms"],
            "detection_count": res["detection_count"],
            "class_counts": res["class_counts"],
            "detections": res["detections"],
            "original_jpeg_b64": res["original_jpeg_b64"],
            "preprocessed_jpeg_b64": res["preprocessed_jpeg_b64"],
            "annotated_jpeg_b64": res["annotated_jpeg_b64"],
        }
        self._broadcast(payload)

    def get_summary(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "session_id": self.session_id,
                "filename": self.filename,
                "model_used": self.model_name,
                "status": self._status,
                "error_message": self._error_message,
                "fps": self.fps,
                "width": self.width,
                "height": self.height,
                "total_frames": self.total_frames,
                "processed_frames": len(self.frame_records),
                "total_detections": self.total_detections,
                "class_totals": dict(self.total_class_counts),
                "video_ready": self.annotated_mp4_path.exists() and len(self.frame_records) > 0,
                "frames": list(self.frame_records),
            }

    def get_frame_jpeg(self, frame_idx: int, kind: str = "annotated") -> Optional[bytes]:
        if kind == "preprocessed" and self.preprocessed_mp4_path.exists():
            target_path = self.preprocessed_mp4_path
        elif kind == "original" and self.uploaded_path and self.uploaded_path.exists():
            target_path = self.uploaded_path
        else:
            target_path = self.annotated_mp4_path

        if not target_path.exists():
            return None

        cache_key = str(target_path)
        with self._replay_cap_lock:
            entry = self._replay_caps.get(cache_key)
            if entry is None:
                cap = cv2.VideoCapture(str(target_path))
                if not cap.isOpened():
                    return None
                last_idx = -1
            else:
                cap, last_idx = entry

            if frame_idx != last_idx + 1:
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, frame_idx))
            ok, frame = cap.read()
            if not ok or frame is None:
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, frame_idx))
                ok, frame = cap.read()
            self._replay_caps[cache_key] = (cap, frame_idx if ok else -1)

        if not ok or frame is None:
            return None
        enc_ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if enc_ok else None

    def _worker(self) -> None:
        cap = None
        annotated_writer = None
        preprocessed_writer = None
        run_started = time.perf_counter()

        try:
            resolved = resolve_model_identifier(self.model_name)
            model = inference_engine.get_model(resolved, session_key=f"quick:{self.session_id}")

            cap = cv2.VideoCapture(self.source)
            if not cap.isOpened():
                raise RuntimeError(f"無法開啟影片來源: {self.filename}")

            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            if fps <= 0.1 or fps > 120.0:
                fps = 30.0
            total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            self.fps = fps
            self.total_frames = total_frames
            self._status = "running"

            frame_idx = 0
            ema_fps = fps
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")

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
                self.width = w
                self.height = h

                if annotated_writer is None:
                    annotated_writer = cv2.VideoWriter(str(self._annotated_raw_path), fourcc, fps, (w, h))
                if preprocessed_writer is None:
                    preprocessed_writer = cv2.VideoWriter(str(self._preprocessed_raw_path), fourcc, fps, (w, h))

                res = self._infer_single_frame(model, frame)

                annotated_bgr = res["annotated_bgr"]
                preprocessed_bgr = res["preprocessed_bgr"]
                if annotated_bgr.shape[:2] != (h, w):
                    annotated_bgr = cv2.resize(annotated_bgr, (w, h))
                if preprocessed_bgr.shape[:2] != (h, w):
                    preprocessed_bgr = cv2.resize(preprocessed_bgr, (w, h))
                annotated_writer.write(annotated_bgr)
                preprocessed_writer.write(preprocessed_bgr)

                elapsed_frame = max(1e-4, time.perf_counter() - t_start)
                ema_fps = 0.8 * ema_fps + 0.2 * (1.0 / elapsed_frame)
                elapsed_total = round(time.perf_counter() - run_started, 1)

                if total_frames > 0:
                    done_frames = frame_idx + 1
                    progress_pct = min(100.0, round((done_frames / total_frames) * 100.0, 1))
                    remaining = max(0, total_frames - done_frames)
                    eta_sec: Optional[float] = round(remaining / max(ema_fps, 0.1), 1)
                else:
                    progress_pct = 0.0
                    eta_sec = None

                with self._lock:
                    paused_now = self._paused
                    speed_rate = self._speed_rate
                    self.total_detections += res["detection_count"]
                    for cname, cnt in res["class_counts"].items():
                        self.total_class_counts[cname] = self.total_class_counts.get(cname, 0) + cnt
                    self.frame_records.append(
                        {
                            "frame_idx": frame_idx,
                            "t": round(frame_idx / fps, 3),
                            "task": res["task"],
                            "model_used": self.model_name,
                            "width": w,
                            "height": h,
                            "preprocess_ms": res["preprocess_ms"],
                            "inference_ms": res["inference_ms"],
                            "detection_count": res["detection_count"],
                            "class_counts": res["class_counts"],
                            "detections": res["detections"],
                        }
                    )
                    self._history.append(
                        {
                            "frame_idx": frame_idx,
                            "total_frames": total_frames,
                            "fps": fps,
                            "actual_fps": round(ema_fps, 1),
                            "elapsed_sec": elapsed_total,
                            "eta_sec": eta_sec,
                            "progress_pct": progress_pct,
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
                    "elapsed_sec": elapsed_total,
                    "eta_sec": eta_sec,
                    "progress_pct": progress_pct,
                    "width": w,
                    "height": h,
                    "paused": paused_now,
                    "speed_rate": speed_rate,
                    "task": res["task"],
                    "preprocess_ms": res["preprocess_ms"],
                    "inference_ms": res["inference_ms"],
                    "detection_count": res["detection_count"],
                    "class_counts": res["class_counts"],
                    "detections": res["detections"],
                    "original_jpeg_b64": res["original_jpeg_b64"],
                    "preprocessed_jpeg_b64": res["preprocessed_jpeg_b64"],
                    "annotated_jpeg_b64": res["annotated_jpeg_b64"],
                }
                self._broadcast(payload)

                if not paused_now and speed_rate < 1.0:
                    target_dt = (1.0 / fps) / speed_rate
                    remain = target_dt - elapsed_frame
                    if remain > 0:
                        time.sleep(min(remain, 0.5))

                frame_idx += 1

            if annotated_writer is not None:
                annotated_writer.release()
                annotated_writer = None
            if preprocessed_writer is not None:
                preprocessed_writer.release()
                preprocessed_writer = None
            transcode_to_h264(self._annotated_raw_path, self.annotated_mp4_path)
            transcode_to_h264(self._preprocessed_raw_path, self.preprocessed_mp4_path)

            status = "stopped" if self._stop_flag else "completed"
            with self._lock:
                self._status = status
                if total_frames == 0:
                    self.total_frames = frame_idx
            self._broadcast(
                {
                    "type": "status",
                    "session_id": self.session_id,
                    "status": status,
                    "processed_frames": len(self.frame_records),
                    "total_detections": self.total_detections,
                    "class_totals": dict(self.total_class_counts),
                    "video_ready": True,
                }
            )
        except Exception as exc:
            with self._lock:
                self._status = "failed"
                self._error_message = f"{type(exc).__name__}: {exc}"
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
            if annotated_writer is not None:
                annotated_writer.release()
            if preprocessed_writer is not None:
                preprocessed_writer.release()
            inference_engine.release_session(f"quick:{self.session_id}")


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
        uploaded_path: Optional[Path] = None,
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
            uploaded_path=uploaded_path,
        )
        with self._lock:
            self._sessions[sid] = sess
        sess.start()
        return sess

    def get(self, session_id: str) -> Optional[QuickVideoSession]:
        with self._lock:
            return self._sessions.get(session_id)


quick_video_manager = QuickVideoManager()
