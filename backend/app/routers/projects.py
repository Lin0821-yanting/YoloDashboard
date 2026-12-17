import base64
import os
from pathlib import Path
from typing import Any, Dict, List, Optional
import uuid

import cv2
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, field_validator

import app.config as app_config
from app.config import BASE_DIR, VIDEO_EXTENSIONS
from app.database import (
    create_project,
    delete_project_with_cleanup,
    get_project,
    list_projects,
    update_project,
)
from app.engine.image_ops import apply_image_pipeline, discover_local_pt_models
from app.engine.inference import inference_engine
from app.engine.runner import run_manager
from app.rules.loader import rule_registry

router = APIRouter(prefix="/api/projects", tags=["projects"])

STANDARD_PRESET_MODELS = [
    {"name": "yolo11n.pt", "label": "YOLO11 Nano (最快・輕量偵測)", "task": "detect"},
    {"name": "yolo11s.pt", "label": "YOLO11 Small (速度/精度均衡)", "task": "detect"},
    {"name": "yolo11m.pt", "label": "YOLO11 Medium (高精度偵測)", "task": "detect"},
    {"name": "yolo11n-seg.pt", "label": "YOLO11 Nano Seg (輕量分割)", "task": "segment"},
    {"name": "yolov8n.pt", "label": "YOLOv8 Nano (經典輕量)", "task": "detect"},
    {"name": "yolov8s.pt", "label": "YOLOv8 Small (經典均衡)", "task": "detect"},
]


class ProjectCreate(BaseModel):
    name: str
    model_path: str
    source_type: str = Field(..., pattern="^(video|folder|webcam|rtsp)$")
    source_uri: str
    rois: List[Dict[str, Any]] = Field(default_factory=list)
    rules: List[Dict[str, Any]] = Field(default_factory=list)
    conf_threshold: float = 0.25
    tracker: str = "bytetrack.yaml"
    imgsz: int = Field(default=640, ge=160, le=1280)
    frame_stride: int = Field(default=1, ge=1, le=30)
    preprocess_ops: List[Dict[str, Any]] = Field(default_factory=list)

    @field_validator("name", "model_path", "source_uri")
    @classmethod
    def _non_empty_text(cls, v: str) -> str:
        clean = (v or "").strip()
        if not clean:
            raise ValueError("欄位不可為空白")
        return clean


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    model_path: Optional[str] = None
    source_type: Optional[str] = None
    source_uri: Optional[str] = None
    rois: Optional[List[Dict[str, Any]]] = None
    rules: Optional[List[Dict[str, Any]]] = None
    conf_threshold: Optional[float] = None
    tracker: Optional[str] = None
    imgsz: Optional[int] = Field(default=None, ge=160, le=1280)
    frame_stride: Optional[int] = Field(default=None, ge=1, le=30)
    preprocess_ops: Optional[List[Dict[str, Any]]] = None


class InspectModelRequest(BaseModel):
    model_path: str
    load_if_missing: bool = False


class PreflightRequest(BaseModel):
    model_path: str
    source_type: str
    source_uri: str
    rois: List[Dict[str, Any]] = Field(default_factory=list)
    rules: List[Dict[str, Any]] = Field(default_factory=list)
    preprocess_ops: List[Dict[str, Any]] = Field(default_factory=list)
    load_model: bool = True


@router.get("")
def api_list_projects():
    return {"projects": list_projects()}


@router.post("")
def api_create_project(payload: ProjectCreate):
    proj = create_project(payload.model_dump())
    return {"project": proj}


@router.get("/{project_id}")
def api_get_project(project_id: str):
    proj = get_project(project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"project": proj}


@router.patch("/{project_id}")
def api_update_project(project_id: str, payload: ProjectUpdate):
    patch = payload.model_dump(exclude_unset=True)
    for key in ("name", "model_path", "source_uri"):
        if key in patch:
            clean = str(patch[key] or "").strip()
            if not clean:
                raise HTTPException(status_code=400, detail=f"{key} 不可為空白")
            patch[key] = clean
    proj = update_project(project_id, patch)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    if "rois" in patch:
        for run_sess in list(run_manager._sessions.values()):
            if run_sess.project.get("id") == project_id:
                run_sess.update_rois(proj["rois"])
    return {"project": proj}


@router.delete("/{project_id}")
def api_delete_project(project_id: str):
    res = delete_project_with_cleanup(project_id)
    if not res["deleted"]:
        raise HTTPException(status_code=404, detail="Project not found")
    return res


@router.post("/{project_id}/duplicate")
def api_duplicate_project(project_id: str):
    existing = get_project(project_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Project not found")
    copy_data = {
        "name": f"{existing['name']} (複製)",
        "model_path": existing["model_path"],
        "source_type": existing["source_type"],
        "source_uri": existing["source_uri"],
        "rois": existing.get("rois", []),
        "rules": existing.get("rules", []),
        "conf_threshold": existing.get("conf_threshold", 0.25),
        "tracker": existing.get("tracker", "bytetrack.yaml"),
        "imgsz": existing.get("imgsz", 640),
        "frame_stride": existing.get("frame_stride", 1),
        "preprocess_ops": existing.get("preprocess_ops", []),
    }
    created = create_project(copy_data)
    return {"project": created}


@router.get("/utils/inspect-path")
def api_inspect_path(path: str):
    p = Path(path.strip())
    if not p.exists():
        return {"exists": False, "is_file": False, "is_dir": False, "video_count": 0}
    if p.is_file():
        return {
            "exists": True,
            "is_file": True,
            "is_dir": False,
            "video_count": 1 if p.suffix.lower() in VIDEO_EXTENSIONS else 0,
        }
    videos = [f.name for f in sorted(p.iterdir()) if f.is_file() and f.suffix.lower() in VIDEO_EXTENSIONS]
    return {
        "exists": True,
        "is_file": False,
        "is_dir": True,
        "video_count": len(videos),
        "sample_files": videos[:10],
    }


def _allowed_browse_roots() -> List[Path]:
    """Return authorized roots for safe directory browsing (never expose system dirs like C:\\Windows)."""
    roots: List[Path] = [
        BASE_DIR.resolve(),
        app_config.DATA_DIR.resolve(),
        app_config.UPLOADS_DIR.resolve(),
    ]
    # Test isolation places DATA_DIR under a pytest temp directory outside BASE_DIR
    data_res = app_config.DATA_DIR.resolve()
    if not data_res.is_relative_to(BASE_DIR.resolve()):
        roots.append(data_res.parent)
    env_roots = os.environ.get("YOLO_ALLOWED_BROWSE_ROOTS", "")
    for item in env_roots.split(os.pathsep):
        if item.strip():
            roots.append(Path(item.strip()).resolve())
    for proj in list_projects():
        stype = proj.get("source_type")
        suri = str(proj.get("source_uri") or "").strip()
        if stype in ("video", "folder") and suri:
            p = Path(suri)
            try:
                rp = (p if p.is_dir() else p.parent).resolve()
                if rp.exists():
                    roots.append(rp)
            except OSError:
                pass
    dedup: List[Path] = []
    for r in roots:
        if r not in dedup:
            dedup.append(r)
    return dedup


def _is_under_allowed_roots(target: Path, roots: List[Path]) -> bool:
    try:
        res = target.resolve()
    except OSError:
        return False
    return any(res.is_relative_to(root) for root in roots)


@router.get("/utils/browse")
def api_browse_filesystem(path: str = "", mode: str = "all"):
    """Browse authorized project/media directories, .pt models, and video files safely."""
    app_config.ensure_directories()
    roots = _allowed_browse_roots()
    shortcuts: List[Dict[str, str]] = [
        {"label": "工作區", "path": str(BASE_DIR)},
        {"label": "上傳媒體區", "path": str(app_config.UPLOADS_DIR)},
    ]
    demo_dir = BASE_DIR / "data" / "demo_videos"
    if demo_dir.exists():
        shortcuts.append({"label": "範例影片", "path": str(demo_dir)})
    test_dir = BASE_DIR / "test"
    if test_dir.exists():
        shortcuts.append({"label": "測試資料夾", "path": str(test_dir)})

    if path.strip():
        raw_target = Path(path.strip())
        if not _is_under_allowed_roots(raw_target, roots):
            raise HTTPException(
                status_code=403,
                detail="存取拒絕：僅允許瀏覽授權的專案工作區與媒體資料夾",
            )
        target = raw_target.resolve()
        if not target.exists():
            raise HTTPException(status_code=404, detail=f"找不到指定路徑: {path}")
        if target.is_file():
            target = target.parent
    else:
        target = BASE_DIR.resolve()

    cand_parent = target.parent
    parent_path = str(cand_parent) if cand_parent != target and _is_under_allowed_roots(cand_parent, roots) else None
    dirs: List[Dict[str, Any]] = []
    files: List[Dict[str, Any]] = []

    try:
        entries = sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
    except PermissionError:
        entries = []

    for entry in entries:
        if entry.name.startswith(".") and entry.is_dir():
            continue
        try:
            if entry.is_dir():
                dirs.append({"name": entry.name, "path": str(entry)})
            elif entry.is_file() and mode != "dir":
                ext = entry.suffix.lower()
                is_model = ext == ".pt"
                is_video = ext in VIDEO_EXTENSIONS
                if mode == "model" and not is_model:
                    continue
                if mode == "video" and not is_video:
                    continue
                if mode == "all" and not (is_model or is_video):
                    continue
                files.append(
                    {
                        "name": entry.name,
                        "path": str(entry),
                        "kind": "model" if is_model else "video",
                        "size_mb": round(entry.stat().st_size / (1024 * 1024), 2),
                    }
                )
        except OSError:
            continue

    video_count_here = sum(1 for f in files if f["kind"] == "video")
    return {
        "current_path": str(target),
        "parent_path": parent_path,
        "shortcuts": shortcuts,
        "dirs": dirs[:200],
        "files": files[:200],
        "video_count_here": video_count_here,
    }


@router.get("/utils/models")
def api_project_models():
    return {
        "local_models": discover_local_pt_models(),
        "preset_models": STANDARD_PRESET_MODELS,
    }


@router.post("/utils/inspect-model")
async def api_inspect_model(payload: InspectModelRequest):
    try:
        info = await run_in_threadpool(
            inference_engine.inspect_model,
            payload.model_path,
            payload.load_if_missing,
        )
        return info
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"{type(exc).__name__}: {exc}")


@router.post("/utils/upload-source")
async def api_upload_project_source(files: List[UploadFile] = File(...)):
    app_config.ensure_directories()
    if not files:
        raise HTTPException(status_code=400, detail="請至少選擇一個影片檔")

    batch_dir = (app_config.UPLOADS_DIR / f"project_{uuid.uuid4().hex[:8]}").resolve()
    batch_dir.mkdir(parents=True, exist_ok=True)
    saved: List[str] = []

    for f in files[:200]:
        if not f.filename:
            continue
        safe_name = Path(f.filename.replace("\\", "/")).name
        if not safe_name or safe_name.startswith("."):
            continue
        if Path(safe_name).suffix.lower() not in VIDEO_EXTENSIONS:
            continue
        dest = (batch_dir / safe_name).resolve()
        if not dest.is_relative_to(batch_dir):
            continue
        dest.write_bytes(await f.read())
        saved.append(safe_name)

    if not saved:
        raise HTTPException(status_code=400, detail="未偵測到支援的影片格式 (mp4/avi/mov/mkv)")

    return {
        "source_type": "folder" if len(saved) > 1 else "video",
        "source_uri": str(batch_dir if len(saved) > 1 else (batch_dir / saved[0])),
        "file_count": len(saved),
        "files": saved,
    }


def _probe_capture_preview(
    source: Any,
    preprocess_ops: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    cap = cv2.VideoCapture(source)
    if not cap.isOpened():
        return {"opened": False}
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if fps <= 0.1 or fps > 120.0:
            fps = 30.0
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        ok, frame = cap.read()
        preview_b64 = ""
        raw_preview_b64 = ""
        if ok and frame is not None:
            if width == 0 or height == 0:
                height, width = frame.shape[:2]
            has_ops = bool(preprocess_ops and any(op.get("enabled", True) for op in preprocess_ops))
            if has_ops:
                raw_ok, raw_buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
                if raw_ok:
                    raw_preview_b64 = base64.b64encode(raw_buf.tobytes()).decode("ascii")
                display_frame = apply_image_pipeline(frame, preprocess_ops or [])
            else:
                display_frame = frame
            enc_ok, buf = cv2.imencode(".jpg", display_frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            if enc_ok:
                preview_b64 = base64.b64encode(buf.tobytes()).decode("ascii")
        duration_sec = round(total_frames / fps, 1) if total_frames > 0 and fps > 0 else None
        return {
            "opened": bool(ok),
            "fps": round(fps, 1),
            "width": width,
            "height": height,
            "total_frames": total_frames,
            "duration_sec": duration_sec,
            "preview_jpeg_b64": preview_b64,
            "raw_preview_jpeg_b64": raw_preview_b64 or preview_b64,
        }
    finally:
        cap.release()


@router.post("/utils/preflight")
async def api_preflight_check(payload: PreflightRequest):
    """Run 4-point preflight validation (model, source + frame preview, ROIs, rules)."""

    def _run():
        checks: List[Dict[str, str]] = []
        ready = True

        # 1. Model Check
        model_meta: Dict[str, Any] = {}
        try:
            model_meta = inference_engine.inspect_model(
                payload.model_path, load_if_missing=payload.load_model
            )
            if model_meta["loaded"]:
                checks.append(
                    {
                        "id": "model",
                        "label": "YOLO 模型權重",
                        "status": "ok",
                        "detail": f"模型已載入（{model_meta['task']} · {model_meta['class_count']} 個類別"
                        + (f" · {model_meta['size_mb']} MB" if model_meta.get("size_mb") else "")
                        + "）",
                    }
                )
            elif model_meta["exists_local"]:
                checks.append(
                    {
                        "id": "model",
                        "label": "YOLO 模型權重",
                        "status": "ok",
                        "detail": f"檔案存在 ({model_meta['size_mb']} MB)",
                    }
                )
            elif model_meta["is_preset"]:
                checks.append(
                    {
                        "id": "model",
                        "label": "YOLO 模型權重",
                        "status": "warn",
                        "detail": f"預訓練模型 {payload.model_path} 將於啟動時自動下載",
                    }
                )
            else:
                ready = False
                checks.append(
                    {
                        "id": "model",
                        "label": "YOLO 模型權重",
                        "status": "error",
                        "detail": f"找不到模型檔案：{payload.model_path}",
                    }
                )
        except Exception as exc:
            ready = False
            checks.append(
                {
                    "id": "model",
                    "label": "YOLO 模型權重",
                    "status": "error",
                    "detail": f"模型載入失敗：{exc}",
                }
            )

        # 2. Source Check + Frame Preview
        source_meta: Dict[str, Any] = {"video_count": 0, "sample_files": []}
        src = payload.source_uri.strip()
        stype = payload.source_type
        if not src:
            ready = False
            checks.append(
                {
                    "id": "source",
                    "label": "影像輸入來源",
                    "status": "error",
                    "detail": "尚未設定影片資料夾、檔案或攝影機來源",
                }
            )
        elif stype in ("video", "folder"):
            p = Path(src)
            if not p.exists():
                ready = False
                checks.append(
                    {
                        "id": "source",
                        "label": "影像輸入來源",
                        "status": "error",
                        "detail": f"找不到路徑：{src}",
                    }
                )
            else:
                files = (
                    [p]
                    if (stype == "video" and p.is_file())
                    else [
                        f
                        for f in sorted(p.iterdir())
                        if f.is_file() and f.suffix.lower() in VIDEO_EXTENSIONS
                    ]
                    if p.is_dir()
                    else []
                )
                if not files:
                    ready = False
                    checks.append(
                        {
                            "id": "source",
                            "label": "影像輸入來源",
                            "status": "error",
                            "detail": "指定位置沒有可讀取的影片檔 (mp4/avi/mov/mkv)",
                        }
                    )
                else:
                    probe = _probe_capture_preview(str(files[0]), preprocess_ops=payload.preprocess_ops)
                    source_meta = {
                        "video_count": len(files),
                        "sample_files": [f.name for f in files[:10]],
                        **probe,
                    }
                    if probe.get("opened"):
                        checks.append(
                            {
                                "id": "source",
                                "label": "影像輸入來源",
                                "status": "ok",
                                "detail": f"共 {len(files)} 部影片 · 首片 {probe['width']}×{probe['height']} @ {probe['fps']} FPS",
                            }
                        )
                    else:
                        ready = False
                        checks.append(
                            {
                                "id": "source",
                                "label": "影像輸入來源",
                                "status": "error",
                                "detail": f"找到 {files[0].name}，但 OpenCV 無法解碼影像",
                            }
                        )
        else:
            cap_src: Any = int(src) if src.isdigit() else src
            probe = _probe_capture_preview(cap_src, preprocess_ops=payload.preprocess_ops)
            source_meta = {"video_count": 1, "sample_files": [src], **probe}
            if probe.get("opened"):
                checks.append(
                    {
                        "id": "source",
                        "label": "影像輸入來源",
                        "status": "ok",
                        "detail": f"串流連線成功 · {probe['width']}×{probe['height']}",
                    }
                )
            else:
                ready = False
                checks.append(
                    {
                        "id": "source",
                        "label": "影像輸入來源",
                        "status": "error",
                        "detail": f"無法開啟即時來源：{src}",
                    }
                )

        # 3. ROI & Rules Cross-Check
        enabled_rules = [r for r in payload.rules if r.get("enabled", True)]
        roi_names = {r.get("name") or r.get("id") for r in payload.rois}
        model_cls_names = {c["name"].lower() for c in model_meta.get("classes", [])}

        rule_warnings: List[str] = []
        for rc in enabled_rules:
            rid = rc.get("rule_id", "")
            params = rc.get("params") or {}
            # Check ROI/Line reference
            for key in ("roi_name", "line_name"):
                ref = str(params.get(key, "")).strip()
                if ref and ref not in roi_names:
                    rule_warnings.append(f"規則 {rid} 指定區域「{ref}」，但尚未在畫面標記")
            # Check class name existence if model classes are loaded
            if model_cls_names:
                for key in ("target_classes", "target_class", "primary_class", "required_class"):
                    raw_cls = str(params.get(key, "")).strip()
                    if not raw_cls:
                        continue
                    for cname in [c.strip() for c in raw_cls.split(",") if c.strip()]:
                        if cname.lower() not in model_cls_names:
                            rule_warnings.append(f"規則 {rid} 目標類別「{cname}」不在模型輸出類別中")

        if not enabled_rules:
            checks.append(
                {
                    "id": "rules",
                    "label": "判斷規則與 ROI",
                    "status": "warn",
                    "detail": "尚未啟用任何判斷規則（將僅顯示 YOLO 偵測框）",
                }
            )
        elif rule_warnings:
            checks.append(
                {
                    "id": "rules",
                    "label": "判斷規則與 ROI",
                    "status": "warn",
                    "detail": "；".join(rule_warnings[:3]),
                }
            )
        else:
            checks.append(
                {
                    "id": "rules",
                    "label": "判斷規則與 ROI",
                    "status": "ok",
                    "detail": f"已啟用 {len(enabled_rules)} 條規則，類別與 ROI 設定相容",
                }
            )

        if rule_registry.get_errors():
            checks.append(
                {
                    "id": "custom_py",
                    "label": "自訂 Python 腳本",
                    "status": "warn",
                    "detail": f"有 {len(rule_registry.get_errors())} 個自訂規則載入錯誤",
                }
            )

        return {
            "ready": ready,
            "checks": checks,
            "model_meta": model_meta,
            "source_meta": source_meta,
        }

    return await run_in_threadpool(_run)


@router.post("/utils/create-demo")
async def api_create_demo_project():
    """Generate synthetic multi-clip demo videos (with real person crop so YOLO triggers reliably) and create a starter project."""

    def _build_demo():
        import numpy as np

        app_config.ensure_directories()
        demo_dir = app_config.DATA_DIR / "demo_videos"
        demo_dir.mkdir(parents=True, exist_ok=True)

        # Locate Ultralytics bundled real person asset (zidane.jpg) so standard COCO models detect a real person offline
        person_patch = None
        try:
            import ultralytics

            asset_img = Path(ultralytics.__file__).parent / "assets" / "zidane.jpg"
            if asset_img.exists():
                raw_img = cv2.imread(str(asset_img))
                if raw_img is not None:
                    target_h = 210
                    scale = target_h / float(raw_img.shape[0])
                    target_w = max(80, int(raw_img.shape[1] * scale))
                    person_patch = cv2.resize(raw_img, (target_w, target_h))
        except Exception:
            person_patch = None

        clips = [
            ("demo_zone_entry.mp4", True),
            ("demo_corridor_quiet.mp4", False),
        ]
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        fps = 12.0
        w, h = 640, 360

        for fname, with_motion in clips:
            out_path = demo_dir / fname
            writer = cv2.VideoWriter(str(out_path), fourcc, fps, (w, h))
            for idx in range(48):
                frame = np.full((h, w, 3), 236, dtype=np.uint8)
                # Corridor background boundary & zone marker backdrop
                cv2.rectangle(frame, (40, 40), (w - 40, h - 40), (195, 205, 218), 2)
                if with_motion and 8 <= idx <= 44:
                    if person_patch is not None:
                        ph, pw = person_patch.shape[:2]
                        cx = int(w * 0.5 + ((idx - 26) / 18.0) * 55)
                        x0 = max(45, min(w - 45 - pw, cx - pw // 2))
                        y0 = 96
                        frame[y0 : y0 + ph, x0 : x0 + pw] = person_patch
                    else:
                        cx = int(w * 0.5)
                        cy = 205
                        cv2.circle(frame, (cx, cy - 45), 18, (59, 130, 246), -1)
                        cv2.rectangle(frame, (cx - 24, cy - 24), (cx + 24, cy + 52), (37, 99, 235), -1)

                cv2.putText(
                    frame,
                    f"YoloDashboard Demo - {fname} - F{idx:02d}",
                    (52, 68),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.58,
                    (71, 85, 105),
                    2,
                )
                writer.write(frame)
            writer.release()

        local_pts = discover_local_pt_models()
        model_path = local_pts[0]["path"] if local_pts else "yolo11n.pt"

        proj = create_project(
            {
                "name": "入門範例：警戒區侵入偵測",
                "model_path": model_path,
                "source_type": "folder",
                "source_uri": str(demo_dir),
                "rois": [
                    {
                        "id": "zone_a",
                        "name": "zone_a",
                        "type": "polygon",
                        "points": [[0.2, 0.22], [0.8, 0.22], [0.8, 0.9], [0.2, 0.9]],
                        "color": "#a855f7",
                    }
                ],
                "rules": [
                    {
                        "rule_id": "builtin.roi_zone",
                        "enabled": True,
                        "params": {
                            "roi_name": "zone_a",
                            "target_classes": "person",
                            "min_conf": 0.35,
                            "dwell_seconds": 0.8,
                            "anchor": "center",
                        },
                    }
                ],
                "conf_threshold": 0.25,
                "tracker": "bytetrack.yaml",
                "imgsz": 480,
                "frame_stride": 2,
            }
        )
        return proj

    project = await run_in_threadpool(_build_demo)
    return {"project": project}
