import asyncio
import base64
from collections import deque
import copy
import threading
import time
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Set, Tuple

import cv2

import app.config as app_config
from app.config import VIDEO_EXTENSIONS, ensure_directories
from app.database import (
    create_run,
    create_video,
    get_project,
    replace_video_events,
    update_project,
    update_run,
    update_video,
    utc_now_iso,
)
from app.engine.cache import EventAccumulator, evaluate_rules_on_frame, write_cache_line
from app.engine.image_ops import apply_image_pipeline
from app.engine.inference import inference_engine
from app.engine.video_codec import write_frames_h264
from app.rules.base import Detection
from app.rules.loader import rule_registry


def _discover_video_files(source_type: str, source_uri: str) -> List[Path]:
    p = Path(source_uri)
    if source_type == "video":
        if not p.exists() or not p.is_file():
            raise FileNotFoundError(f"找不到影片檔案: {source_uri}")
        return [p]
    if source_type == "folder":
        if not p.exists() or not p.is_dir():
            raise FileNotFoundError(f"找不到影片資料夾: {source_uri}")
        files = [
            f
            for f in sorted(p.iterdir())
            if f.is_file() and f.suffix.lower() in VIDEO_EXTENSIONS
        ]
        if not files:
            raise FileNotFoundError(f"資料夾內沒有支援的影片檔 ({', '.join(sorted(VIDEO_EXTENSIONS))}): {source_uri}")
        return files
    raise ValueError(f"Unsupported batch source_type: {source_type}")


class _AsyncStreamReader:
    """Dedicated background reader thread for live Webcam/RTSP streams so stale frames never pile up."""

    def __init__(self, cap: cv2.VideoCapture) -> None:
        self._cap = cap
        self._lock = threading.Lock()
        self._stop = False
        self._latest_frame = None
        self._latest_ok = True
        self._seq = 0
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while not self._stop:
            ok, frame = self._cap.read()
            with self._lock:
                self._latest_ok = bool(ok)
                if ok and frame is not None:
                    self._latest_frame = frame
                    self._seq += 1
            if not ok:
                break

    def read_latest(self, timeout_sec: float = 2.0):
        deadline = time.perf_counter() + timeout_sec
        while time.perf_counter() < deadline:
            with self._lock:
                if self._latest_frame is not None:
                    return True, self._latest_frame.copy()
                if not self._latest_ok:
                    return False, None
            time.sleep(0.01)
        return False, None

    def stop(self) -> None:
        self._stop = True
        self._thread.join(timeout=1.0)


def _save_ring_buffer_clip(frames: List[Any], out_path: Path, fps: float) -> Optional[str]:
    return write_frames_h264(frames, out_path, fps)


def _build_project_snapshot(project: Dict[str, Any]) -> Dict[str, Any]:
    """Create an immutable config snapshot for reproducibility and historical run review."""
    return {
        "project_id": project.get("id"),
        "name": project.get("name"),
        "model_path": project.get("model_path"),
        "source_type": project.get("source_type"),
        "source_uri": project.get("source_uri"),
        "rois": copy.deepcopy(project.get("rois", [])),
        "rules": copy.deepcopy(project.get("rules", [])),
        "conf_threshold": float(project.get("conf_threshold", 0.25)),
        "tracker": project.get("tracker", "bytetrack.yaml"),
        "imgsz": int(project.get("imgsz", 640) or 640),
        "frame_stride": max(1, int(project.get("frame_stride", 1) or 1)),
        "preprocess_ops": copy.deepcopy(project.get("preprocess_ops", [])),
    }


class RunSession:
    """Manages execution, pause/step/speed control, and WebSocket broadcast for one run."""

    def __init__(self, run_record: Dict[str, Any], project: Dict[str, Any]) -> None:
        self.run_id: str = run_record["id"]
        self.project: Dict[str, Any] = copy.deepcopy(project)
        self.mode: str = run_record["mode"]

        self._lock = threading.Lock()
        self._stop_flag = False
        self._paused = False
        self._speed_rate = 1.0
        self._step_budget = 0
        self._history: Deque[Dict[str, Any]] = deque(maxlen=180)
        self._history_cursor: int = -1  # -1 means at live head

        self._subscribers: Set[Tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()
        self._last_payload: Optional[Dict[str, Any]] = None
        self._event_log: Deque[Dict[str, Any]] = deque(maxlen=100)

        self.rule_instances = rule_registry.build_rule_instances(project.get("rules", []))
        self.rule_states: Dict[str, Dict[str, Any]] = {}
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run_worker, daemon=True)
        self._thread.start()

    def subscribe(self, loop: asyncio.AbstractEventLoop) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=30)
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
        self._broadcast_control_state()
        threading.Thread(
            target=lambda: update_run(self.run_id, status="paused"),
            daemon=True,
        ).start()

    def resume(self) -> None:
        with self._lock:
            self._paused = False
            self._history_cursor = -1
        self._broadcast_control_state()
        threading.Thread(
            target=lambda: update_run(self.run_id, status="running"),
            daemon=True,
        ).start()

    def stop(self) -> None:
        with self._lock:
            self._stop_flag = True
            self._paused = False

    def set_speed(self, rate: float) -> None:
        with self._lock:
            self._speed_rate = max(0.1, min(4.0, float(rate)))
        self._broadcast_control_state()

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

    def update_rule_params(self, rule_id: str, params: Dict[str, Any]) -> None:
        with self._lock:
            for rid, rule in self.rule_instances:
                if rid == rule_id:
                    rule.update_params(params)
            # Also sync back to project dict in memory
            for cfg in self.project.get("rules", []):
                if cfg.get("rule_id") == rule_id:
                    cfg.setdefault("params", {}).update(params)
            rules_copy = copy.deepcopy(self.project.get("rules", []))
            project_snapshot = _build_project_snapshot(self.project)
            project_id = self.project["id"]
            snap = self._get_current_paused_snapshot()
        # Persist live-tuned params so reload_rules & subsequent runs preserve edits
        target_db = app_config.DB_PATH

        def _persist_params() -> None:
            try:
                if not target_db.parent.exists():
                    return
                update_project(project_id, {"rules": rules_copy}, db_path=target_db)
                update_run(self.run_id, config_snapshot=project_snapshot, db_path=target_db)
            except Exception:
                pass

        threading.Thread(target=_persist_params, daemon=True).start()
        if snap is not None:
            self._replay_snapshot(snap)

    def update_rois(self, rois: List[Dict[str, Any]]) -> None:
        with self._lock:
            self.project["rois"] = rois
            snap = self._get_current_paused_snapshot()
        if snap is not None:
            self._replay_snapshot(snap)

    def reload_rules(self) -> Dict[str, Any]:
        res = rule_registry.reload()
        with self._lock:
            live_params = {
                cfg.get("rule_id"): copy.deepcopy(cfg.get("params", {}))
                for cfg in self.project.get("rules", [])
                if cfg.get("rule_id")
            }
            fresh_project = get_project(self.project["id"])
            if fresh_project:
                for cfg in fresh_project.get("rules", []):
                    rid = cfg.get("rule_id")
                    if rid in live_params:
                        cfg.setdefault("params", {}).update(live_params[rid])
                self.project = fresh_project
            self.rule_instances = rule_registry.build_rule_instances(self.project.get("rules", []))
            active_ids = {rid for rid, _ in self.rule_instances}
            for stale_id in [k for k in list(self.rule_states.keys()) if k not in active_ids]:
                del self.rule_states[stale_id]
            snap = self._get_current_paused_snapshot()
        if snap is not None:
            self._replay_snapshot(snap)
        return res

    def _get_current_paused_snapshot(self) -> Optional[Dict[str, Any]]:
        if not self._paused or not self._history:
            return None
        if self._history_cursor == -1:
            return self._history[-1]
        return self._history[self._history_cursor]

    def _broadcast_control_state(self) -> None:
        with self._lock:
            last = dict(self._last_payload) if self._last_payload else None
            paused = self._paused
            speed = self._speed_rate
        if last is not None:
            last["paused"] = paused
            last["speed_rate"] = speed
            last["status"] = "paused" if paused else "running"
            self._broadcast(last)

    def _replay_snapshot(self, snap: Dict[str, Any]) -> None:
        detections = [Detection.from_dict(d) for d in snap["detections"]]
        # Restore exact rule states entering that frame so paused parameter tuning reflects dwell/streak accurately
        temp_states: Dict[str, Dict[str, Any]] = copy.deepcopy(snap.get("rule_states_before") or {})
        with self._lock:
            rule_instances = list(self.rule_instances)
            rois = list(self.project.get("rois", []))
            paused = self._paused
            speed = self._speed_rate
            event_log = list(self._event_log)

        rr_list, any_triggered, highest_level = evaluate_rules_on_frame(
            rule_instances=rule_instances,
            rule_states=temp_states,
            frame_idx=snap["frame_idx"],
            timestamp=snap["t"],
            fps=snap["fps"],
            width=snap["width"],
            height=snap["height"],
            detections=detections,
            rois=rois,
        )
        payload = {
            "type": "frame",
            "run_id": self.run_id,
            "video_id": snap["video_id"],
            "filename": snap["filename"],
            "frame_idx": snap["frame_idx"],
            "total_frames": snap["total_frames"],
            "fps": snap["fps"],
            "actual_fps": snap["actual_fps"],
            "width": snap["width"],
            "height": snap["height"],
            "paused": paused,
            "speed_rate": speed,
            "status": "paused" if paused else "running",
            "triggered": any_triggered,
            "level": highest_level,
            "frame_jpeg_b64": snap["frame_jpeg_b64"],
            "detections": snap["detections"],
            "rois": rois,
            "rule_results": rr_list,
            "event_log": event_log,
        }
        self._broadcast(payload)

    def _run_worker(self) -> None:
        ensure_directories()
        try:
            if self.mode == "batch":
                files = _discover_video_files(self.project["source_type"], self.project["source_uri"])
                video_records = []
                for f in files:
                    vrec = create_video(
                        {
                            "run_id": self.run_id,
                            "file_path": str(f),
                            "filename": f.name,
                            "status": "pending",
                        }
                    )
                    video_records.append((f, vrec))

                total_alerts = 0
                total_yolo_infer_ms = 0.0
                total_infer_calls = 0
                total_processed_frames = 0
                for idx, (fpath, vrec) in enumerate(video_records):
                    if self._stop_flag:
                        break
                    inference_engine.reset_tracker(self.project["model_path"], session_key=self.run_id)
                    v_metrics: Dict[str, Any] = {}
                    alerts = self._process_capture(
                        source=str(fpath),
                        video_rec=vrec,
                        video_index=idx + 1,
                        video_total=len(video_records),
                        is_stream=False,
                        out_metrics=v_metrics,
                    )
                    total_alerts += alerts
                    total_yolo_infer_ms += float(v_metrics.get("yolo_infer_ms", 0.0))
                    total_infer_calls += int(v_metrics.get("infer_calls", 0))
                    total_processed_frames += int(v_metrics.get("processed_frames", 0))

                final_status = "stopped" if self._stop_flag else "completed"
                update_run(
                    self.run_id,
                    status=final_status,
                    finished_at=utc_now_iso(),
                    summary={
                        "video_count": len(video_records),
                        "total_alerts": total_alerts,
                        "frame_stride": max(1, int(self.project.get("frame_stride", 1) or 1)),
                        "total_processed_frames": total_processed_frames,
                        "infer_calls": total_infer_calls,
                        "yolo_infer_ms": round(total_yolo_infer_ms, 2),
                    },
                )
                self._broadcast(
                    {
                        "type": "run_status",
                        "run_id": self.run_id,
                        "status": final_status,
                        "video_count": len(video_records),
                        "total_alerts": total_alerts,
                    }
                )
            else:
                src_raw = self.project["source_uri"].strip()
                src: Any = int(src_raw) if src_raw.isdigit() else src_raw
                vrec = create_video(
                    {
                        "run_id": self.run_id,
                        "file_path": src_raw,
                        "filename": f"Live ({src_raw})",
                        "status": "running",
                    }
                )
                alerts = self._process_capture(
                    source=src,
                    video_rec=vrec,
                    video_index=1,
                    video_total=1,
                    is_stream=True,
                )
                final_status = "stopped" if self._stop_flag else "completed"
                update_run(
                    self.run_id,
                    status=final_status,
                    finished_at=utc_now_iso(),
                    summary={"video_count": 1, "total_alerts": alerts},
                )
                self._broadcast({"type": "run_status", "run_id": self.run_id, "status": final_status})
        except Exception as exc:
            update_run(
                self.run_id,
                status="failed",
                finished_at=utc_now_iso(),
                summary={"error": f"{type(exc).__name__}: {exc}"},
            )
            self._broadcast(
                {
                    "type": "error",
                    "run_id": self.run_id,
                    "status": "failed",
                    "message": f"{type(exc).__name__}: {exc}",
                }
            )
        finally:
            inference_engine.release_session(self.run_id)

    def _process_capture(
        self,
        source: Any,
        video_rec: Dict[str, Any],
        video_index: int,
        video_total: int,
        is_stream: bool,
        out_metrics: Optional[Dict[str, Any]] = None,
    ) -> int:
        cap = cv2.VideoCapture(source)
        if not cap.isOpened():
            update_video(video_rec["id"], {"status": "failed"})
            raise RuntimeError(f"無法開啟影像來源: {source}")

        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if fps <= 0.1 or fps > 120.0:
            fps = 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        total_frames = 0 if is_stream else int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        cache_path = app_config.CACHE_DIR / f"{video_rec['id']}.jsonl"
        thumb_path = app_config.THUMBNAILS_DIR / f"{video_rec['id']}.jpg"
        update_video(
            video_rec["id"],
            {
                "fps": fps,
                "width": width,
                "height": height,
                "total_frames": total_frames,
                "cache_path": str(cache_path),
                "thumbnail_path": str(thumb_path),
                "status": "running",
            },
        )

        with self._lock:
            self.rule_states.clear()
            for _, rule in self.rule_instances:
                rule.on_start(video_rec)

        acc = EventAccumulator()
        frame_idx = 0
        saved_alert_thumb = False
        ema_fps = fps
        frame_stride = max(1, int(self.project.get("frame_stride", 1) or 1))
        imgsz = max(160, min(1280, int(self.project.get("imgsz", 640) or 640)))
        last_detections: List[Detection] = []
        yolo_infer_ms = 0.0
        infer_calls = 0
        preprocess_total_ms = 0.0
        stream_t0 = time.perf_counter()
        stream_reader = _AsyncStreamReader(cap) if is_stream else None
        ring_buffer: Optional[Deque[Any]] = deque(maxlen=max(24, int(fps * 4))) if is_stream else None
        ring_clip_path: Optional[str] = None

        try:
            with cache_path.open("w", encoding="utf-8") as cache_fh:
                while not self._stop_flag:
                    step_taken = False
                    # Wait while paused unless step budget > 0
                    while True:
                        with self._lock:
                            stop = self._stop_flag
                            paused = self._paused
                            if not paused or self._step_budget > 0:
                                if paused and self._step_budget > 0:
                                    self._step_budget -= 1
                                    step_taken = True
                                break
                        if stop:
                            break
                        time.sleep(0.03)

                    if self._stop_flag:
                        break

                    t0 = time.perf_counter()
                    if stream_reader is not None:
                        ok, frame = stream_reader.read_latest()
                    else:
                        ok, frame = cap.read()
                    if not ok or frame is None:
                        break

                    if ring_buffer is not None:
                        ring_buffer.append(frame.copy())

                    h, w = frame.shape[:2]
                    if width == 0 or height == 0:
                        width, height = w, h

                    # Live streams use wall-clock elapsed seconds so timers don't drift on slow FPS
                    timestamp = (time.perf_counter() - stream_t0) if is_stream else (frame_idx / fps)
                    should_infer = step_taken or (frame_idx % frame_stride == 0)
                    preprocess_ops = list(self.project.get("preprocess_ops") or [])
                    has_preprocess = any(op.get("enabled", True) for op in preprocess_ops)
                    if has_preprocess and (should_infer or frame_idx == 0):
                        t_pre = time.perf_counter()
                        proc_frame = apply_image_pipeline(frame, preprocess_ops)
                        preprocess_total_ms += (time.perf_counter() - t_pre) * 1000.0
                    else:
                        proc_frame = frame

                    if should_infer:
                        t_inf = time.perf_counter()
                        detections = inference_engine.infer_frame(
                            model_path=self.project["model_path"],
                            frame=proc_frame,
                            conf=float(self.project.get("conf_threshold", 0.25)),
                            tracker=self.project.get("tracker", "bytetrack.yaml"),
                            imgsz=imgsz,
                            session_key=self.run_id,
                        )
                        yolo_infer_ms += (time.perf_counter() - t_inf) * 1000.0
                        infer_calls += 1
                        last_detections = detections
                    else:
                        detections = list(last_detections)
                    write_cache_line(cache_fh, frame_idx, timestamp, detections)

                    with self._lock:
                        rule_instances = list(self.rule_instances)
                        rois = list(self.project.get("rois", []))

                    rule_states_before = copy.deepcopy(self.rule_states)
                    rr_list, any_triggered, highest_level = evaluate_rules_on_frame(
                        rule_instances=rule_instances,
                        rule_states=self.rule_states,
                        frame_idx=frame_idx,
                        timestamp=timestamp,
                        fps=fps,
                        width=width,
                        height=height,
                        detections=detections,
                        rois=rois,
                    )
                    acc.update(frame_idx, timestamp, rr_list)

                    should_broadcast = should_infer or any_triggered or frame_idx == 0
                    if has_preprocess and should_broadcast and not should_infer and frame_idx != 0:
                        proc_frame = apply_image_pipeline(frame, preprocess_ops)
                    display_frame = proc_frame

                    # Save thumbnail on first frame or first alert frame
                    if frame_idx == 0 or (any_triggered and not saved_alert_thumb):
                        cv2.imwrite(str(thumb_path), display_frame)
                        if any_triggered:
                            saved_alert_thumb = True
                            if ring_buffer is not None and ring_clip_path is None:
                                clip_dest = app_config.EXPORTS_DIR / f"alert_{video_rec['id'][:8]}_{frame_idx}.mp4"
                                ring_clip_path = _save_ring_buffer_clip(list(ring_buffer), clip_dest, fps)

                    if any_triggered:
                        for rr in rr_list:
                            if rr.get("triggered"):
                                self._event_log.appendleft(
                                    {
                                        "video_id": video_rec["id"],
                                        "frame_idx": frame_idx,
                                        "t": round(timestamp, 2),
                                        "rule_name": rr.get("rule_name", rr["rule_id"]),
                                        "level": rr.get("level", "alert"),
                                        "message": rr.get("message", ""),
                                        "filename": video_rec["filename"],
                                    }
                                )

                    det_dicts = [d.to_dict() for d in detections]

                    if should_broadcast:
                        encode_ok, buf = cv2.imencode(".jpg", display_frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
                        b64_str = base64.b64encode(buf.tobytes()).decode("ascii") if encode_ok else ""
                    else:
                        b64_str = ""

                    elapsed = max(1e-4, time.perf_counter() - t0)
                    inst_fps = 1.0 / elapsed
                    ema_fps = 0.8 * ema_fps + 0.2 * inst_fps

                    # Re-read control flags right before building snapshot/payload so a slow
                    # infer_frame() never overwrites an in-flight pause/speed command.
                    with self._lock:
                        paused_now = self._paused
                        speed_rate = self._speed_rate
                        rois = list(self.project.get("rois", []))
                        if should_broadcast:
                            snap = {
                                "video_id": video_rec["id"],
                                "filename": video_rec["filename"],
                                "frame_idx": frame_idx,
                                "total_frames": total_frames,
                                "t": timestamp,
                                "fps": fps,
                                "actual_fps": round(ema_fps, 1),
                                "width": width,
                                "height": height,
                                "frame_jpeg_b64": b64_str,
                                "detections": det_dicts,
                                "rule_states_before": rule_states_before,
                            }
                            self._history.append(snap)
                            self._history_cursor = -1

                    if should_broadcast:
                        payload = {
                            "type": "frame",
                            "run_id": self.run_id,
                            "video_id": video_rec["id"],
                            "video_index": video_index,
                            "video_total": video_total,
                            "filename": video_rec["filename"],
                            "frame_idx": frame_idx,
                            "total_frames": total_frames,
                            "fps": fps,
                            "actual_fps": round(ema_fps, 1),
                            "width": width,
                            "height": height,
                            "paused": paused_now,
                            "speed_rate": speed_rate,
                            "status": "paused" if paused_now else "running",
                            "triggered": any_triggered,
                            "level": highest_level,
                            "frame_jpeg_b64": b64_str,
                            "detections": det_dicts,
                            "rois": rois,
                            "rule_results": rr_list,
                            "event_log": list(self._event_log),
                        }
                        self._broadcast(payload)

                    # Pace offline playback if requested slower/faster than natural
                    if not is_stream and not paused_now and speed_rate < 1.0:
                        target_dt = (1.0 / fps) / speed_rate
                        remain = target_dt - elapsed
                        if remain > 0:
                            time.sleep(min(remain, 0.5))

                    frame_idx += 1
        finally:
            if stream_reader is not None:
                stream_reader.stop()
            cap.release()

        events = acc.flush()
        if ring_clip_path and events:
            events[0]["snapshot_path"] = ring_clip_path
        replace_video_events(video_rec["id"], events)
        if out_metrics is not None:
            out_metrics["yolo_infer_ms"] = round(yolo_infer_ms, 2)
            out_metrics["infer_calls"] = infer_calls
            out_metrics["processed_frames"] = frame_idx
        update_video(
            video_rec["id"],
            {
                "total_frames": frame_idx if total_frames == 0 else total_frames,
                "alert_count": len(events),
                "status": "stopped" if self._stop_flag else "completed",
                "summary": {
                    "event_count": len(events),
                    "processed_frames": frame_idx,
                    "frame_stride": frame_stride,
                    "infer_calls": infer_calls,
                    "yolo_infer_ms": round(yolo_infer_ms, 2),
                    "preprocess_ms": round(preprocess_total_ms, 2),
                },
            },
        )
        return len(events)


class RunManager:
    """Registry of active RunSession instances."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: Dict[str, RunSession] = {}

    def start_run(self, project_id: str) -> Dict[str, Any]:
        project = get_project(project_id)
        if not project:
            raise KeyError(f"Project not found: {project_id}")

        mode = "live" if project["source_type"] in ("webcam", "rtsp") else "batch"
        # Validate batch path upfront so API returns immediate feedback
        if mode == "batch":
            _discover_video_files(project["source_type"], project["source_uri"])

        snapshot = _build_project_snapshot(project)
        run_rec = create_run(project_id=project_id, mode=mode, status="running", config_snapshot=snapshot)
        session = RunSession(run_rec, project)
        with self._lock:
            # Prune old finished sessions to bound memory while preserving active sessions
            for rid in [k for k, s in self._sessions.items() if s._thread and not s._thread.is_alive()]:
                self._sessions.pop(rid, None)
            self._sessions[run_rec["id"]] = session
        session.start()
        return run_rec

    def get_session(self, run_id: str) -> Optional[RunSession]:
        with self._lock:
            return self._sessions.get(run_id)

    def stop_run(self, run_id: str) -> bool:
        session = self.get_session(run_id)
        if not session:
            return False
        session.stop()
        return True


run_manager = RunManager()
