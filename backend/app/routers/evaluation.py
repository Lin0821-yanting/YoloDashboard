from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.database import (
    add_ground_truth,
    delete_ground_truth,
    get_run,
    get_video,
    list_ground_truth,
    list_videos,
    update_ground_truth,
)
from app.engine.evaluation import (
    benchmark_run_strides,
    compare_runs,
    evaluate_run,
    sweep_all_rules,
    sweep_run_parameters,
)
from app.rules.loader import rule_registry

router = APIRouter(tags=["evaluation"])


class GroundTruthCreateRequest(BaseModel):
    label: str = "alert"
    start_sec: float = Field(..., ge=0.0)
    end_sec: float = Field(..., ge=0.0)
    start_frame: int = Field(default=0, ge=0)
    end_frame: int = Field(default=0, ge=0)
    note: str = ""


class GroundTruthUpdateRequest(BaseModel):
    label: Optional[str] = None
    note: Optional[str] = None


class SweepRequest(BaseModel):
    rule_id: Optional[str] = None
    param_grid: Optional[Dict[str, List[Any]]] = None
    iou_threshold: float = Field(default=0.5, ge=0.0, le=1.0)
    tolerance_sec: float = Field(default=0.0, ge=0.0, le=10.0)


class GroundTruthImportItem(BaseModel):
    filename: str
    label: str = "alert"
    start_sec: float = Field(..., ge=0.0)
    end_sec: float = Field(..., ge=0.0)
    start_frame: int = Field(default=0, ge=0)
    end_frame: int = Field(default=0, ge=0)
    note: str = ""


class GroundTruthImportRequest(BaseModel):
    items: List[GroundTruthImportItem]
    replace_existing: bool = False


class CompareRunsRequest(BaseModel):
    run_id_a: str
    run_id_b: str


@router.get("/api/videos/{video_id}/ground-truth")
def api_list_ground_truth(video_id: str):
    if not get_video(video_id):
        raise HTTPException(status_code=404, detail="Video not found")
    return {"ground_truth": list_ground_truth(video_id)}


@router.post("/api/videos/{video_id}/ground-truth")
def api_add_ground_truth(video_id: str, payload: GroundTruthCreateRequest):
    if not get_video(video_id):
        raise HTTPException(status_code=404, detail="Video not found")
    item = add_ground_truth(
        video_id=video_id,
        start_sec=payload.start_sec,
        end_sec=payload.end_sec,
        label=payload.label,
        start_frame=payload.start_frame,
        end_frame=payload.end_frame,
        note=payload.note,
    )
    return {"ground_truth": item}


@router.patch("/api/ground-truth/{gt_id}")
def api_update_ground_truth(gt_id: str, payload: GroundTruthUpdateRequest):
    item = update_ground_truth(gt_id, label=payload.label, note=payload.note)
    if not item:
        raise HTTPException(status_code=404, detail="Ground truth event not found")
    return {"ground_truth": item}


@router.delete("/api/ground-truth/{gt_id}")
def api_delete_ground_truth(gt_id: str):
    ok = delete_ground_truth(gt_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Ground truth event not found")
    return {"deleted": True}


@router.get("/api/runs/{run_id}/evaluate")
@router.post("/api/runs/{run_id}/evaluate")
def api_evaluate_run(
    run_id: str,
    rule_id: Optional[str] = Query(default=None),
    iou_threshold: float = Query(default=0.5, ge=0.0, le=1.0),
    tolerance_sec: float = Query(default=0.0, ge=0.0, le=10.0),
):
    try:
        return evaluate_run(
            run_id,
            rule_id=rule_id,
            iou_threshold=iou_threshold,
            tolerance_sec=tolerance_sec,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/api/runs/{run_id}/sweep")
def api_sweep_run(run_id: str, payload: SweepRequest):
    try:
        return sweep_run_parameters(
            run_id=run_id,
            registry=rule_registry,
            rule_id=payload.rule_id,
            param_grid=payload.param_grid,
            iou_threshold=payload.iou_threshold,
            tolerance_sec=payload.tolerance_sec,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/runs/{run_id}/sweep-all")
def api_sweep_all_rules(run_id: str, payload: SweepRequest):
    try:
        return sweep_all_rules(
            run_id=run_id,
            registry=rule_registry,
            iou_threshold=payload.iou_threshold,
            tolerance_sec=payload.tolerance_sec,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/runs/compare")
def api_compare_runs(payload: CompareRunsRequest):
    try:
        return compare_runs(payload.run_id_a, payload.run_id_b)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/api/runs/{run_id}/benchmark")
def api_benchmark_run(run_id: str):
    try:
        return benchmark_run_strides(run_id=run_id, registry=rule_registry)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/api/runs/{run_id}/export-gt")
def api_export_run_gt(run_id: str):
    """Export all Ground Truth annotations for a run as portable JSON keyed by video filename."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    videos = list_videos(run_id)
    items = []
    for v in videos:
        for gt in list_ground_truth(v["id"]):
            items.append(
                {
                    "filename": v["filename"],
                    "label": gt["label"],
                    "start_sec": gt["start_sec"],
                    "end_sec": gt["end_sec"],
                    "start_frame": gt["start_frame"],
                    "end_frame": gt["end_frame"],
                    "note": gt["note"],
                }
            )
    return {"run_id": run_id, "project_id": run_rec["project_id"], "count": len(items), "items": items}


@router.post("/api/runs/{run_id}/import-gt")
def api_import_run_gt(run_id: str, payload: GroundTruthImportRequest):
    """Import portable Ground Truth annotations into a run matched by video filename."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    by_name = {v["filename"]: v for v in list_videos(run_id)}
    if payload.replace_existing:
        for v in by_name.values():
            for existing_gt in list_ground_truth(v["id"]):
                delete_ground_truth(existing_gt["id"])

    existing_keys = set()
    for v in by_name.values():
        for gt in list_ground_truth(v["id"]):
            existing_keys.add((v["filename"], gt["label"], round(gt["start_sec"], 2), round(gt["end_sec"], 2)))

    imported = 0
    skipped = 0
    for it in payload.items:
        v = by_name.get(it.filename)
        if not v:
            skipped += 1
            continue
        k = (it.filename, it.label, round(it.start_sec, 2), round(it.end_sec, 2))
        if k in existing_keys:
            continue
        fps = float(v.get("fps") or 30.0)
        sf = it.start_frame if it.start_frame > 0 else int(round(it.start_sec * fps))
        ef = it.end_frame if it.end_frame > 0 else int(round(it.end_sec * fps))
        add_ground_truth(
            video_id=v["id"],
            start_sec=it.start_sec,
            end_sec=it.end_sec,
            label=it.label,
            start_frame=sf,
            end_frame=ef,
            note=it.note,
        )
        existing_keys.add(k)
        imported += 1
    return {"run_id": run_id, "imported": imported, "skipped": skipped}
