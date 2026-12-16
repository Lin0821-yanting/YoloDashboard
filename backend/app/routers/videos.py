import csv
import io
import mimetypes
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse, StreamingResponse

from app.database import get_project, get_run, get_video, list_events, list_videos
from app.engine.cache import build_video_playback_data
from app.rules.loader import rule_registry

router = APIRouter(tags=["videos"])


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
    data = build_video_playback_data(video, project, rule_registry, offset=offset, limit=limit)
    data["events"] = list_events(video_id)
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
