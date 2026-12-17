from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.database import (
    add_ground_truth,
    delete_ground_truth,
    get_video,
    list_ground_truth,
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
