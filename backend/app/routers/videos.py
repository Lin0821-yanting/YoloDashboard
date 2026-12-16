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

from app.database import get_project, get_run, get_video, list_events, list_videos
from app.engine.cache import build_video_playback_data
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
