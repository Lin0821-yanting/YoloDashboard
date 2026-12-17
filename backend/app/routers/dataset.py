import io
import json
from pathlib import Path
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote
import uuid
import zipfile

import cv2
import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator

import app.config as app_config
from app.database import (
    auto_split_dataset,
    create_dataset,
    create_dataset_item,
    delete_dataset_item,
    delete_dataset_with_cleanup,
    get_dataset,
    get_dataset_item,
    get_video,
    list_dataset_items,
    list_datasets,
    list_events,
    update_dataset,
    update_dataset_item,
)
from app.engine.image_ops import resolve_model_identifier
from app.engine.inference import inference_engine

router = APIRouter(tags=["dataset"])

ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


class DatasetCreate(BaseModel):
    name: str
    description: str = ""
    classes: List[str] = Field(default_factory=lambda: ["person", "waste", "bag", "box"])

    @field_validator("name")
    @classmethod
    def _non_empty_name(cls, v: str) -> str:
        clean = (v or "").strip()
        if not clean:
            raise ValueError("資料集名稱不可為空白")
        return clean


class DatasetUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    classes: Optional[List[str]] = None
    class_remap: Optional[Dict[str, int]] = None


class DatasetBoxIn(BaseModel):
    id: Optional[str] = None
    class_id: int = 0
    x_center: float
    y_center: float
    width: float
    height: float
    source: str = "manual"
    conf: Optional[float] = None


class DatasetItemAnnotationsUpdate(BaseModel):
    annotations: Optional[List[DatasetBoxIn]] = None
    split: Optional[str] = Field(default=None, pattern="^(train|val)$")


class DatasetImportFramesRequest(BaseModel):
    video_id: str
    interval_sec: float = Field(default=1.0, ge=0.1, le=60.0)
    max_frames: int = Field(default=20, ge=1, le=120)
    only_alerts: bool = False
    prelabel: bool = False
    model_name: str = "yolo11n.pt"
    conf: float = Field(default=0.25, ge=0.01, le=0.99)
    split: str = Field(default="auto", pattern="^(auto|train|val)$")


class DatasetPrelabelRequest(BaseModel):
    item_ids: Optional[List[str]] = None
    model_name: str = "yolo11n.pt"
    conf: float = Field(default=0.25, ge=0.01, le=0.99)
    imgsz: int = Field(default=640, ge=160, le=1280)
    overwrite: bool = False
    add_missing_classes: bool = True


class DatasetAutoSplitRequest(BaseModel):
    val_ratio: float = Field(default=0.2, ge=0.0, le=0.8)


def _dataset_images_dir(dataset_id: str) -> Path:
    d = app_config.DATASETS_DIR / dataset_id / "images"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _safe_stem(filename: str) -> str:
    stem = Path(filename).stem
    cleaned = re.sub(r"[^A-Za-z0-9._\u4e00-\u9fff-]+", "_", stem).strip("._")
    return cleaned or "image"


def _assign_split(requested: str, existing_count: int) -> str:
    if requested in ("train", "val"):
        return requested
    # 80/20 deterministic rotation on upload/import when set to auto
    return "val" if (existing_count % 5 == 4) else "train"


def _prelabel_single_image(
    img_path: Path,
    model_path: str,
    conf: float,
    imgsz: int,
    classes: List[str],
    add_missing_classes: bool,
) -> tuple[List[Dict[str, Any]], List[str]]:
    frame = cv2.imread(str(img_path))
    if frame is None:
        return [], classes
    h, w = frame.shape[:2]
    if w <= 0 or h <= 0:
        return [], classes

    detections = inference_engine.infer_frame(
        model_path=model_path,
        frame=frame,
        conf=conf,
        tracker="none",
        imgsz=imgsz,
    )

    updated_classes = list(classes)
    lower_index = {c.lower(): idx for idx, c in enumerate(updated_classes)}
    boxes: List[Dict[str, Any]] = []

    for det in detections:
        cname = str(det.cls_name).strip()
        if not cname:
            continue
        cid = lower_index.get(cname.lower())
        if cid is None:
            if not add_missing_classes:
                continue
            cid = len(updated_classes)
            updated_classes.append(cname)
            lower_index[cname.lower()] = cid

        x1, y1, x2, y2 = det.bbox
        bw = max(1.0, x2 - x1)
        bh = max(1.0, y2 - y1)
        xc = (x1 + x2) * 0.5 / w
        yc = (y1 + y2) * 0.5 / h
        nw = bw / w
        nh = bh / h
        boxes.append(
            {
                "id": uuid.uuid4().hex[:12],
                "class_id": cid,
                "x_center": round(max(0.0, min(1.0, xc)), 6),
                "y_center": round(max(0.0, min(1.0, yc)), 6),
                "width": round(max(0.002, min(1.0, nw)), 6),
                "height": round(max(0.002, min(1.0, nh)), 6),
                "source": "ai",
                "conf": round(float(det.conf), 4),
            }
        )

    return boxes, updated_classes


@router.get("/api/datasets")
def api_list_datasets():
    return {"datasets": list_datasets()}


@router.post("/api/datasets")
def api_create_dataset(payload: DatasetCreate):
    ds = create_dataset(
        name=payload.name,
        description=payload.description,
        classes=payload.classes,
    )
    return {"dataset": ds}


@router.get("/api/datasets/{dataset_id}")
def api_get_dataset(dataset_id: str):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return {"dataset": ds}


@router.patch("/api/datasets/{dataset_id}")
def api_update_dataset(dataset_id: str, payload: DatasetUpdate):
    if payload.name is not None and not payload.name.strip():
        raise HTTPException(status_code=400, detail="資料集名稱不可為空白")
    ds = update_dataset(
        dataset_id=dataset_id,
        name=payload.name,
        description=payload.description,
        classes=payload.classes,
        class_remap=payload.class_remap,
    )
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return {"dataset": ds}


@router.delete("/api/datasets/{dataset_id}")
def api_delete_dataset(dataset_id: str):
    res = delete_dataset_with_cleanup(dataset_id)
    if not res["deleted"]:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return res


@router.get("/api/datasets/{dataset_id}/items")
def api_list_dataset_items(dataset_id: str):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return {"dataset": ds, "items": list_dataset_items(dataset_id)}


@router.post("/api/datasets/{dataset_id}/upload-images")
async def api_upload_dataset_images(
    dataset_id: str,
    files: List[UploadFile] = File(...),
    split: str = Form("auto"),
):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")

    img_dir = _dataset_images_dir(dataset_id)
    existing_count = ds["item_count"]
    created: List[Dict[str, Any]] = []

    for f in files:
        raw_name = Path(f.filename or "").name or "image.jpg"
        ext = Path(raw_name).suffix.lower()
        if ext not in ALLOWED_IMAGE_EXTS:
            ext = ".jpg"
        raw_bytes = await f.read()
        if not raw_bytes:
            continue
        arr = np.frombuffer(raw_bytes, dtype=np.uint8)
        decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if decoded is None:
            continue
        h, w = decoded.shape[:2]
        iid = str(uuid.uuid4())
        disk_name = f"{iid[:8]}_{_safe_stem(raw_name)}{ext}"
        dest = img_dir / disk_name
        dest.write_bytes(raw_bytes)

        assigned_split = _assign_split(split, existing_count)
        existing_count += 1
        item = create_dataset_item(
            dataset_id=dataset_id,
            filename=raw_name,
            image_path=str(dest),
            width=w,
            height=h,
            split=assigned_split,
            source_info="upload",
            annotations=[],
            item_id=iid,
        )
        created.append(item)

    if not created:
        raise HTTPException(status_code=400, detail="未收到可解碼的圖片檔案（請使用 JPG / PNG / BMP / WEBP）")

    return {"dataset": get_dataset(dataset_id), "items": created, "added": len(created)}


@router.post("/api/datasets/{dataset_id}/import-video-frames")
async def api_import_video_frames(dataset_id: str, payload: DatasetImportFramesRequest):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")

    vid = get_video(payload.video_id)
    if not vid:
        raise HTTPException(status_code=404, detail="Video not found")
    video_path = Path(vid["file_path"])
    if not video_path.exists():
        raise HTTPException(status_code=404, detail="來源影片檔案不存在於磁碟")

    events = list_events(payload.video_id) if payload.only_alerts else []
    img_dir = _dataset_images_dir(dataset_id)

    def _extract_frames() -> List[Dict[str, Any]]:
        cap = cv2.VideoCapture(str(video_path))
        if not cap.isOpened():
            raise HTTPException(status_code=400, detail="無法開啟來源影片檔")
        try:
            fps = float(cap.get(cv2.CAP_PROP_FPS) or vid.get("fps") or 30.0)
            if fps <= 0:
                fps = 30.0
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or vid.get("total_frames") or 0)
            step = max(1, int(round(fps * payload.interval_sec)))

            indices: List[int] = []
            if payload.only_alerts:
                seen = set()
                for ev in events:
                    s_f = max(0, int(ev["start_frame"]))
                    e_f = max(s_f, int(ev["end_frame"]))
                    cur = s_f
                    while cur <= e_f:
                        if cur not in seen:
                            seen.add(cur)
                            indices.append(cur)
                        cur += step
                indices.sort()
            else:
                if total > 0:
                    indices = list(range(0, total, step))
                else:
                    indices = [0]

            if len(indices) > payload.max_frames:
                # Evenly sample across candidate indices so coverage stays balanced
                stride = np.linspace(0, len(indices) - 1, payload.max_frames, dtype=int)
                indices = [indices[int(i)] for i in stride]

            base_stem = _safe_stem(vid["filename"])
            extracted: List[Dict[str, Any]] = []
            existing_count = ds["item_count"]

            for f_idx in indices:
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(f_idx))
                ok, frame = cap.read()
                if not ok or frame is None:
                    continue
                h, w = frame.shape[:2]
                ok_enc, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 95])
                if not ok_enc:
                    continue
                iid = str(uuid.uuid4())
                sec = f_idx / fps
                out_filename = f"{base_stem}_f{f_idx:05d}.jpg"
                dest = img_dir / f"{iid[:8]}_{out_filename}"
                dest.write_bytes(buf.tobytes())

                assigned_split = _assign_split(payload.split, existing_count)
                existing_count += 1
                item = create_dataset_item(
                    dataset_id=dataset_id,
                    filename=out_filename,
                    image_path=str(dest),
                    width=w,
                    height=h,
                    split=assigned_split,
                    source_info=f"video:{vid['filename']}@{sec:.1f}s",
                    annotations=[],
                    item_id=iid,
                )
                extracted.append(item)
            return extracted
        finally:
            cap.release()

    created_items = await run_in_threadpool(_extract_frames)
    if not created_items:
        raise HTTPException(status_code=400, detail="此條件下無可擷取的影格（若勾選僅擷取異常區間，請確認該影片有觸發事件）")

    if payload.prelabel:
        resolved_model = resolve_model_identifier(payload.model_name)

        def _prelabel_new():
            cur_classes = list(get_dataset(dataset_id)["classes"])
            updated_items: List[Dict[str, Any]] = []
            for it in created_items:
                boxes, cur_classes = _prelabel_single_image(
                    Path(it["image_path"]),
                    resolved_model,
                    payload.conf,
                    640,
                    cur_classes,
                    True,
                )
                if cur_classes != get_dataset(dataset_id)["classes"]:
                    update_dataset(dataset_id, classes=cur_classes)
                updated_items.append(update_dataset_item(it["id"], annotations=boxes) or it)
            return updated_items

        created_items = await run_in_threadpool(_prelabel_new)

    return {"dataset": get_dataset(dataset_id), "items": created_items, "added": len(created_items)}


@router.get("/api/dataset-items/{item_id}/image")
def api_get_dataset_item_image(item_id: str):
    item = get_dataset_item(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    p = Path(item["image_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="Image file missing")
    return FileResponse(str(p), headers={"Cache-Control": "private, max-age=3600"})


@router.put("/api/dataset-items/{item_id}/annotations")
def api_update_dataset_item_annotations(item_id: str, payload: DatasetItemAnnotationsUpdate):
    anns_payload = (
        [b.model_dump() for b in payload.annotations]
        if payload.annotations is not None
        else None
    )
    updated = update_dataset_item(item_id, annotations=anns_payload, split=payload.split)
    if not updated:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    return {"item": updated, "dataset": get_dataset(updated["dataset_id"])}


@router.delete("/api/dataset-items/{item_id}")
def api_delete_dataset_item(item_id: str):
    item = get_dataset_item(item_id)
    if not item:
        raise HTTPException(status_code=404, detail="Dataset item not found")
    ds_id = item["dataset_id"]
    delete_dataset_item(item_id)
    return {"deleted": True, "dataset": get_dataset(ds_id)}


@router.post("/api/datasets/{dataset_id}/auto-split")
def api_auto_split_dataset(dataset_id: str, payload: DatasetAutoSplitRequest):
    res = auto_split_dataset(dataset_id, val_ratio=payload.val_ratio)
    if res is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return {"dataset": get_dataset(dataset_id), **res}


@router.post("/api/datasets/{dataset_id}/prelabel")
async def api_prelabel_dataset(dataset_id: str, payload: DatasetPrelabelRequest):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")

    all_items = list_dataset_items(dataset_id)
    target_set = set(payload.item_ids) if payload.item_ids else None
    candidates = [
        it
        for it in all_items
        if (target_set is None or it["id"] in target_set)
        and (payload.overwrite or target_set is not None or it["box_count"] == 0)
    ]

    if not candidates:
        return {"dataset": ds, "processed": 0, "boxes_added": 0, "items": []}

    resolved_model = resolve_model_identifier(payload.model_name)

    def _run_batch():
        cur_classes = list(ds["classes"])
        boxes_total = 0
        updated_items: List[Dict[str, Any]] = []
        for it in candidates:
            new_boxes, cur_classes = _prelabel_single_image(
                Path(it["image_path"]),
                resolved_model,
                payload.conf,
                payload.imgsz,
                cur_classes,
                payload.add_missing_classes,
            )
            if cur_classes != get_dataset(dataset_id)["classes"]:
                update_dataset(dataset_id, classes=cur_classes)

            final_boxes = new_boxes if (payload.overwrite or it["box_count"] == 0) else (it["annotations"] + new_boxes)
            saved = update_dataset_item(it["id"], annotations=final_boxes)
            if saved:
                updated_items.append(saved)
            boxes_total += len(new_boxes)
        return updated_items, boxes_total

    try:
        updated_items, boxes_total = await run_in_threadpool(_run_batch)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"AI 預標註失敗: {type(exc).__name__}: {exc}")

    return {
        "dataset": get_dataset(dataset_id),
        "processed": len(updated_items),
        "boxes_added": boxes_total,
        "items": updated_items,
    }


@router.get("/api/datasets/{dataset_id}/export-yolo")
def api_export_dataset_yolo(dataset_id: str):
    ds = get_dataset(dataset_id)
    if not ds:
        raise HTTPException(status_code=404, detail="Dataset not found")
    items = list_dataset_items(dataset_id)
    classes: List[str] = ds["classes"]

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for folder in ("images/train/", "images/val/", "labels/train/", "labels/val/"):
            zf.writestr(folder, b"")

        # data.yaml & classes.txt formatted for Ultralytics YOLO training
        yaml_lines = [
            "path: .",
            "train: images/train",
            "val: images/val",
            f"nc: {len(classes)}",
            "names:",
        ]
        for idx, cname in enumerate(classes):
            yaml_lines.append(f"  {idx}: {json.dumps(cname, ensure_ascii=False)}")
        zf.writestr("data.yaml", ("\n".join(yaml_lines) + "\n").encode("utf-8"))
        zf.writestr("classes.txt", ("\n".join(classes) + "\n").encode("utf-8"))

        used_stems: Dict[str, int] = {}
        for it in items:
            img_path = Path(it["image_path"])
            if not img_path.exists():
                continue
            split = "val" if it["split"] == "val" else "train"
            ext = img_path.suffix.lower() or ".jpg"
            base_stem = _safe_stem(it["filename"])
            key = f"{split}/{base_stem}"
            count = used_stems.get(key, 0) + 1
            used_stems[key] = count
            export_stem = base_stem if count == 1 else f"{base_stem}_{count}"

            zf.write(img_path, f"images/{split}/{export_stem}{ext}")

            label_lines: List[str] = []
            for box in it["annotations"]:
                cid = max(0, min(max(0, len(classes) - 1), int(box.get("class_id", 0))))
                label_lines.append(
                    f"{cid} {float(box['x_center']):.6f} {float(box['y_center']):.6f} "
                    f"{float(box['width']):.6f} {float(box['height']):.6f}"
                )
            label_content = ("\n".join(label_lines) + ("\n" if label_lines else "")).encode("utf-8")
            zf.writestr(f"labels/{split}/{export_stem}.txt", label_content)

    safe_ds = _safe_stem(ds["name"])
    ascii_slug = re.sub(r"[^A-Za-z0-9._-]+", "_", ds["name"]).strip("._") or f"ds_{ds['id'][:8]}"
    utf8_filename = quote(f"yolo_dataset_{safe_ds}.zip")
    return Response(
        content=buf.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": (
                f'attachment; filename="yolo_dataset_{ascii_slug}.zip"; '
                f"filename*=UTF-8''{utf8_filename}"
            )
        },
    )
