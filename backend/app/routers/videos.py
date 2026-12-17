from collections import OrderedDict
import csv
import io
import mimetypes
from pathlib import Path
import threading
from typing import Optional, Tuple

import cv2
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse

import app.config as app_config
from app.database import get_project, get_run, get_video, list_events, list_videos
from app.engine.cache import build_video_playback_data
from app.engine.video_codec import transcode_to_h264
from app.rules.loader import rule_registry

router = APIRouter(tags=["videos"])

_CAP_CACHE_LOCK = threading.Lock()
_CAP_CACHE: "OrderedDict[str, Tuple[cv2.VideoCapture, int, threading.Lock]]" = OrderedDict()


def _read_video_frame_jpeg(file_path: Path, frame_idx: int) -> bytes:
    """Decode a single frame as JPEG bytes using a small LRU OpenCV VideoCapture cache."""
    key = str(file_path)
    with _CAP_CACHE_LOCK:
        entry = _CAP_CACHE.get(key)
        if entry is None:
            cap = cv2.VideoCapture(key)
            if not cap.isOpened():
                raise RuntimeError(f"Cannot open video: {key}")
            entry = (cap, -1, threading.Lock())
            _CAP_CACHE[key] = entry
            if len(_CAP_CACHE) > 4:
                _, (old_cap, _, old_lock) = _CAP_CACHE.popitem(last=False)
                with old_lock:
                    old_cap.release()
        else:
            _CAP_CACHE.move_to_end(key)
        cap, cursor, cap_lock = entry

    target = max(0, int(frame_idx))
    with cap_lock:
        if cursor != target:
            cap.set(cv2.CAP_PROP_POS_FRAMES, target)
        ok, frame = cap.read()
        if not ok or frame is None:
            # Clamp to last readable frame when near end
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
            if total > 0 and target >= total:
                cap.set(cv2.CAP_PROP_POS_FRAMES, max(0, total - 1))
                ok, frame = cap.read()
                new_cursor = total
            else:
                new_cursor = -1
        else:
            new_cursor = target + 1

        with _CAP_CACHE_LOCK:
            if key in _CAP_CACHE:
                _CAP_CACHE[key] = (cap, new_cursor, cap_lock)

        if not ok or frame is None:
            raise ValueError(f"Frame {frame_idx} unreadable")

        ok_enc, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 82])
        if not ok_enc:
            raise RuntimeError("JPEG encode failed")
        return buf.tobytes()


@router.get("/api/runs/{run_id}/videos")
def api_list_run_videos(run_id: str, only_alerts: bool = False):
    if not get_run(run_id):
        raise HTTPException(status_code=404, detail="Run not found")
    videos = list_videos(run_id, only_alerts=only_alerts)
    return {"videos": videos}


@router.get("/api/videos/{video_id}")
def api_get_video(video_id: str):
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    return {"video": video}


@router.get("/api/videos/{video_id}/events")
def api_get_video_events(video_id: str):
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    return {"events": list_events(video_id)}


@router.get("/api/videos/{video_id}/playback")
def api_get_video_playback(
    video_id: str,
    offset: int = Query(default=0, ge=0),
    limit: Optional[int] = Query(default=None, ge=1, le=50000),
):
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    run_rec = get_run(video["run_id"])
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    project = get_project(run_rec["project_id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    # Use the run's immutable config_snapshot when available so project edits never contradict old runs
    snap = run_rec.get("config_snapshot") or {}
    effective_project = {**project, **snap} if snap else project
    data = build_video_playback_data(video, effective_project, rule_registry, offset=offset, limit=limit)
    data["events"] = list_events(video_id)
    data["config_snapshot"] = effective_project
    return data


@router.get("/api/videos/{video_id}/thumbnail")
def api_get_video_thumbnail(video_id: str):
    video = get_video(video_id)
    if not video or not video.get("thumbnail_path"):
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    p = Path(video["thumbnail_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="Thumbnail file missing")
    return FileResponse(str(p), media_type="image/jpeg")


@router.get("/api/videos/{video_id}/frame/{frame_idx}")
def api_get_video_frame(video_id: str, frame_idx: int):
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    file_path = Path(video["file_path"])
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Video file not found on disk")
    try:
        jpeg_bytes = _read_video_frame_jpeg(file_path, frame_idx)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    return Response(
        content=jpeg_bytes,
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=120"},
    )


@router.get("/api/videos/{video_id}/stream")
def api_stream_video(video_id: str, request: Request):
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    file_path = Path(video["file_path"])
    if not file_path.exists() or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Video file not found on disk")

    file_size = file_path.stat().st_size
    content_type, _ = mimetypes.guess_type(str(file_path))
    content_type = content_type or "video/mp4"

    range_header = request.headers.get("range")
    if not range_header:
        return FileResponse(str(file_path), media_type=content_type)

    # Parse Range: bytes=start-end
    try:
        unit, rng = range_header.strip().split("=", 1)
        if unit != "bytes":
            raise ValueError("Unsupported range unit")
        start_str, end_str = rng.split("-", 1)
        start = int(start_str) if start_str else 0
        end = int(end_str) if end_str else file_size - 1
        start = max(0, start)
        end = min(file_size - 1, end)
        if start > end:
            raise ValueError("Invalid range")
    except ValueError:
        return Response(status_code=416, headers={"Content-Range": f"bytes */{file_size}"})

    chunk_size = end - start + 1

    def iter_file():
        with file_path.open("rb") as fh:
            fh.seek(start)
            remaining = chunk_size
            while remaining > 0:
                buf = fh.read(min(65536, remaining))
                if not buf:
                    break
                remaining -= len(buf)
                yield buf

    headers = {
        "Content-Range": f"bytes {start}-{end}/{file_size}",
        "Accept-Ranges": "bytes",
        "Content-Length": str(chunk_size),
    }
    return StreamingResponse(iter_file(), status_code=206, media_type=content_type, headers=headers)


@router.get("/api/videos/{video_id}/export-annotated")
def api_export_annotated_video(video_id: str):
    """Render and download MP4 with burned-in YOLO boxes, ROIs, and rule overlays (WBS-B4)."""
    video = get_video(video_id)
    if not video:
        raise HTTPException(status_code=404, detail="Video not found")
    run_rec = get_run(video["run_id"])
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    project = get_project(run_rec["project_id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    src_path = Path(video["file_path"])
    if not src_path.exists():
        raise HTTPException(status_code=404, detail="Source video file missing")

    snap = run_rec.get("config_snapshot") or {}
    effective_project = {**project, **snap} if snap else project
    pb = build_video_playback_data(video, effective_project, rule_registry)
    frame_map = {int(f["frame_idx"]): f for f in pb.get("frames", [])}
    rois = pb.get("rois", [])

    app_config.ensure_directories()
    out_path = app_config.EXPORTS_DIR / f"annotated_{video_id[:8]}.mp4"
    raw_out_path = app_config.EXPORTS_DIR / f"annotated_{video_id[:8]}.raw.mp4"
    cap = cv2.VideoCapture(str(src_path))
    if not cap.isOpened():
        raise HTTPException(status_code=500, detail="Cannot open source video")

    fps = float(video.get("fps") or cap.get(cv2.CAP_PROP_FPS) or 30.0)
    if fps <= 0.1 or fps > 120.0:
        fps = 30.0
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or video.get("width") or 640)
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or video.get("height") or 360)
    writer = cv2.VideoWriter(str(raw_out_path), cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))

    def _hex_to_bgr(hx: str, default=(0, 200, 255)):
        s = (hx or "").lstrip("#")
        if len(s) == 6:
            try:
                return (int(s[4:6], 16), int(s[2:4], 16), int(s[0:2], 16))
            except ValueError:
                pass
        return default

    try:
        idx = 0
        while True:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            fh, fw = frame.shape[:2]
            for roi in rois:
                pts = roi.get("points", [])
                if len(pts) >= 2:
                    px_pts = [(int(px * fw if px <= 1 else px), int(py * fh if py <= 1 else py)) for px, py in pts]
                    col = _hex_to_bgr(roi.get("color", "#a855f7"), (247, 85, 168))
                    for i in range(len(px_pts) - 1):
                        cv2.line(frame, px_pts[i], px_pts[i + 1], col, 2)
                    if roi.get("type") == "polygon" and len(px_pts) >= 3:
                        cv2.line(frame, px_pts[-1], px_pts[0], col, 2)
            fdata = frame_map.get(idx)
            if fdata:
                for d in fdata.get("detections", []):
                    x1, y1, x2, y2 = [int(v) for v in d["bbox"]]
                    cv2.rectangle(frame, (x1, y1), (x2, y2), (248, 189, 56), 1)
                for ov in fdata.get("overlays", []):
                    col = _hex_to_bgr(ov.get("color", "#ef4444"), (68, 68, 239))
                    if ov.get("kind") == "box":
                        bx1, by1, bx2, by2 = [int(v) for v in ov["bbox"]]
                        cv2.rectangle(frame, (bx1, by1), (bx2, by2), col, int(ov.get("thickness", 2)))
                        if ov.get("label"):
                            cv2.putText(frame, str(ov["label"]), (bx1, max(16, by1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, col, 2)
                    elif ov.get("kind") == "line":
                        p1 = tuple(int(v) for v in ov["p1"])
                        p2 = tuple(int(v) for v in ov["p2"])
                        cv2.line(frame, p1, p2, col, int(ov.get("thickness", 2)))
            writer.write(frame)
            idx += 1
    finally:
        cap.release()
        writer.release()

    transcode_to_h264(raw_out_path, out_path)
    return FileResponse(
        str(out_path),
        media_type="video/mp4",
        filename=f"annotated_{Path(video['filename']).stem}.mp4",
    )


@router.get("/api/runs/{run_id}/export-csv")
def api_export_run_csv(run_id: str):
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    videos = list_videos(run_id)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["video_filename", "rule_name", "level", "start_frame", "end_frame", "start_sec", "end_sec", "message"])
    for v in videos:
        for ev in list_events(v["id"]):
            writer.writerow(
                [
                    v["filename"],
                    ev["rule_name"],
                    ev["level"],
                    ev["start_frame"],
                    ev["end_frame"],
                    ev["start_sec"],
                    ev["end_sec"],
                    ev["message"],
                ]
            )
    csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="run_{run_id[:8]}_events.csv"'},
    )
