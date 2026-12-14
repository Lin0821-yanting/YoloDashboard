import json
from pathlib import Path
from typing import Any, Dict, List, Optional
import uuid

import cv2
import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.config import UPLOADS_DIR, ensure_directories
from app.engine.image_ops import (
    IMAGE_OPS_CATALOG,
    PRESET_MODELS,
    apply_image_pipeline,
    discover_local_pt_models,
    encode_jpeg_b64,
    run_image_inference,
)
from app.engine.quick_video import quick_video_manager

router = APIRouter(prefix="/api/image", tags=["image"])


def _decode_upload_image(raw_bytes: bytes) -> np.ndarray:
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="無法解碼上傳的圖片格式，請使用 JPG / PNG / BMP / WEBP")
    return img


def _parse_ops(ops_json: str) -> List[Dict[str, Any]]:
    if not ops_json.strip():
        return []
    try:
        parsed = json.loads(ops_json)
        if not isinstance(parsed, list):
            raise ValueError("ops must be a JSON array")
        return parsed
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"影像處理參數格式錯誤: {exc}")


@router.get("/models")
def api_image_models():
    return {
        "presets": PRESET_MODELS,
        "local_models": discover_local_pt_models(),
        "ops_catalog": IMAGE_OPS_CATALOG,
    }


@router.post("/preview-ops")
async def api_preview_image_ops(
    file: UploadFile = File(...),
    ops_json: str = Form("[]"),
):
    raw = await file.read()
    img = _decode_upload_image(raw)
    ops = _parse_ops(ops_json)

    def _run():
        processed = apply_image_pipeline(img, ops)
        h, w = processed.shape[:2]
        return {
            "width": w,
            "height": h,
            "preprocessed_jpeg_b64": encode_jpeg_b64(processed),
        }

    return await run_in_threadpool(_run)


@router.post("/predict")
async def api_predict_image(
    file: UploadFile = File(...),
    model_name: str = Form("yolo11n.pt"),
    conf: float = Form(0.25),
    iou: float = Form(0.45),
    imgsz: int = Form(640),
    ops_json: str = Form("[]"),
):
    raw = await file.read()
    img = _decode_upload_image(raw)
    ops = _parse_ops(ops_json)
    try:
        result = await run_in_threadpool(
            run_image_inference,
            model_name,
            img,
            ops,
            conf,
            iou,
            imgsz,
        )
        return result
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"{type(exc).__name__}: {exc}")


@router.post("/video/start")
async def api_start_quick_video(
    file: Optional[UploadFile] = File(None),
    source_uri: str = Form(""),
    model_name: str = Form("yolo11n.pt"),
    conf: float = Form(0.25),
    iou: float = Form(0.45),
    imgsz: int = Form(640),
    ops_json: str = Form("[]"),
):
    ensure_directories()
    ops = _parse_ops(ops_json)
    cleanup_path: Optional[Path] = None

    if file is not None and file.filename:
        safe_name = Path(file.filename).name
        dest = UPLOADS_DIR / f"{uuid.uuid4().hex[:8]}_{safe_name}"
        content = await file.read()
        dest.write_bytes(content)
        source: Any = str(dest)
        filename = safe_name
        cleanup_path = dest
    elif source_uri.strip():
        raw_src = source_uri.strip()
        source = int(raw_src) if raw_src.isdigit() else raw_src
        filename = f"Camera {raw_src}" if raw_src.isdigit() else Path(raw_src).name
    else:
        raise HTTPException(status_code=400, detail="請上傳影片檔案或輸入攝影機/RTSP來源")

    sess = quick_video_manager.start_session(
        source=source,
        filename=filename,
        model_name=model_name,
        conf=conf,
        iou=iou,
        imgsz=imgsz,
        ops=ops,
        uploaded_path=cleanup_path,
    )
    return {"session_id": sess.session_id, "filename": filename}


@router.get("/video/{session_id}/summary")
def api_quick_video_summary(session_id: str):
    sess = quick_video_manager.get(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Quick video session not found")
    return sess.get_summary()


@router.get("/video/{session_id}/frame/{frame_idx}")
def api_quick_video_frame(session_id: str, frame_idx: int, kind: str = "annotated"):
    sess = quick_video_manager.get(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Quick video session not found")
    jpeg_bytes = sess.get_frame_jpeg(frame_idx, kind=kind)
    if jpeg_bytes is None:
        raise HTTPException(status_code=404, detail="Frame not available")
    return Response(content=jpeg_bytes, media_type="image/jpeg")


@router.get("/video/{session_id}/download")
def api_download_quick_video(session_id: str):
    sess = quick_video_manager.get(session_id)
    if not sess or not sess.annotated_mp4_path.exists():
        raise HTTPException(status_code=404, detail="Annotated video not ready")
    stem = Path(sess.filename).stem
    out_name = f"yolo_{stem}.mp4"
    return FileResponse(
        path=str(sess.annotated_mp4_path),
        media_type="video/mp4",
        filename=out_name,
    )


class QuickVideoControl(BaseModel):
    action: str  # pause | resume | stop | step | set_speed | update_config
    delta: Optional[int] = 1
    rate: Optional[float] = 1.0
    ops: Optional[List[Dict[str, Any]]] = None
    conf: Optional[float] = None
    iou: Optional[float] = None
    imgsz: Optional[int] = None


@router.post("/video/{session_id}/control")
def api_control_quick_video(session_id: str, payload: QuickVideoControl):
    sess = quick_video_manager.get(session_id)
    if not sess:
        raise HTTPException(status_code=404, detail="Quick video session not found")

    act = payload.action
    if act == "pause":
        sess.pause()
    elif act == "resume":
        sess.resume()
    elif act == "stop":
        sess.stop()
    elif act == "step":
        sess.step(delta=payload.delta or 1)
    elif act == "set_speed":
        sess.set_speed(rate=payload.rate or 1.0)
    elif act == "update_config":
        sess.update_config(ops=payload.ops, conf=payload.conf, iou=payload.iou, imgsz=payload.imgsz)
    else:
        raise HTTPException(status_code=400, detail=f"Unknown action: {act}")
    return {"ok": True}
