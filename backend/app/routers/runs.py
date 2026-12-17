import copy
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.database import (
    copy_ground_truth_to_video,
    create_run,
    create_video,
    get_project,
    get_run,
    list_runs,
    list_videos,
    update_project,
    update_run,
    utc_now_iso,
)
from app.engine.cache import recompute_video_from_cache
from app.engine.runner import _build_project_snapshot, run_manager
from app.rules.loader import rule_registry

router = APIRouter(prefix="/api/runs", tags=["runs"])


class RuleParamOverride(BaseModel):
    rule_id: str
    params: Dict[str, Any]


class RecomputeRunRequest(BaseModel):
    rule_id: Optional[str] = None
    params: Optional[Dict[str, Any]] = None
    overrides: Optional[List[RuleParamOverride]] = None
    sync_project: bool = True


class StartRunRequest(BaseModel):
    project_id: str


class ControlRunRequest(BaseModel):
    action: str  # pause | resume | stop | step | set_speed | update_params | reload_rules
    delta: Optional[int] = 1
    rate: Optional[float] = 1.0
    rule_id: Optional[str] = None
    params: Optional[Dict[str, Any]] = None


@router.get("")
def api_list_runs(project_id: Optional[str] = None):
    return {"runs": list_runs(project_id=project_id)}


@router.post("/start")
def api_start_run(payload: StartRunRequest):
    try:
        run_rec = run_manager.start_run(payload.project_id)
        return {"run": run_rec}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"{type(exc).__name__}: {exc}")


@router.get("/{run_id}")
def api_get_run(run_id: str):
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    return {"run": run_rec}


@router.post("/{run_id}/control")
def api_control_run(run_id: str, payload: ControlRunRequest):
    session = run_manager.get_session(run_id)
    if not session:
        raise HTTPException(status_code=404, detail="Active run session not found")

    act = payload.action
    if act == "pause":
        session.pause()
    elif act == "resume":
        session.resume()
    elif act == "stop":
        session.stop()
    elif act == "step":
        session.step(delta=payload.delta or 1)
    elif act == "set_speed":
        session.set_speed(rate=payload.rate or 1.0)
    elif act == "update_params":
        if payload.rule_id and payload.params is not None:
            session.update_rule_params(payload.rule_id, payload.params)
    elif act == "reload_rules":
        res = session.reload_rules()
        return {"ok": True, "reload": res}
    else:
        raise HTTPException(status_code=400, detail=f"Unknown action: {act}")
    return {"ok": True}


@router.post("/{run_id}/recompute")
def api_recompute_run(run_id: str, payload: Optional[RecomputeRunRequest] = None):
    """Re-evaluate cached detections into a NEW immutable run version without overwriting source snapshot/events."""
    t0 = time.perf_counter()
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    project = get_project(run_rec["project_id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    src_snap = copy.deepcopy(run_rec.get("config_snapshot") or {})
    # Preserve original YOLO capture/inference metadata from the cached run, while pulling
    # rules & ROIs from explicit overrides (or current project if plain recompute).
    has_explicit_override = bool(
        payload and ((payload.rule_id and payload.params is not None) or payload.overrides)
    )
    if has_explicit_override:
        base_rules = copy.deepcopy(src_snap.get("rules") or project.get("rules", []))
        base_rois = copy.deepcopy(src_snap.get("rois") if src_snap.get("rois") is not None else project.get("rois", []))
    else:
        base_rules = copy.deepcopy(project.get("rules", []))
        base_rois = copy.deepcopy(project.get("rois", []))

    effective_project = {**project, **src_snap, "rules": base_rules, "rois": base_rois}

    override_items: List[Dict[str, Any]] = []
    if payload and payload.rule_id and payload.params is not None:
        override_items.append({"rule_id": payload.rule_id, "params": payload.params})
    if payload and payload.overrides:
        for ov in payload.overrides:
            override_items.append({"rule_id": ov.rule_id, "params": ov.params})

    if override_items:
        rules_cfg = copy.deepcopy(effective_project.get("rules", []))
        for item in override_items:
            for cfg in rules_cfg:
                if cfg.get("rule_id") == item["rule_id"]:
                    cfg.setdefault("params", {}).update(item["params"])
        effective_project["rules"] = rules_cfg
        if payload and payload.sync_project:
            update_project(project["id"], {"rules": rules_cfg})

    new_snapshot = _build_project_snapshot(effective_project)
    new_snapshot["parent_run_id"] = run_id

    rule_registry.reload()
    src_videos = list_videos(run_id)
    new_run = create_run(
        project_id=project["id"],
        mode="recompute",
        status="running",
        config_snapshot=new_snapshot,
    )

    total_alerts = 0
    results = []
    for src_v in src_videos:
        cloned_v = create_video(
            {
                "run_id": new_run["id"],
                "file_path": src_v["file_path"],
                "filename": src_v["filename"],
                "fps": src_v["fps"],
                "width": src_v["width"],
                "height": src_v["height"],
                "total_frames": src_v["total_frames"],
                "cache_path": src_v["cache_path"],
                "thumbnail_path": src_v["thumbnail_path"],
                "status": "completed",
            }
        )
        copy_ground_truth_to_video(src_v["id"], cloned_v["id"])
        res = recompute_video_from_cache(cloned_v, effective_project, rule_registry)
        total_alerts += res["alert_count"]
        results.append(res)

    src_summary = run_rec.get("summary") or {}
    recompute_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    new_summary: Dict[str, Any] = {
        "video_count": len(src_videos),
        "total_alerts": total_alerts,
        "parent_run_id": run_id,
        "recomputed_at": utc_now_iso(),
        "recompute_ms": recompute_ms,
    }
    for carry_key in ("frame_stride", "total_processed_frames", "infer_calls", "yolo_infer_ms"):
        if carry_key in src_summary:
            new_summary[carry_key] = src_summary[carry_key]

    final_run = update_run(
        new_run["id"],
        status="completed",
        finished_at=utc_now_iso(),
        summary=new_summary,
        config_snapshot=new_snapshot,
    )
    return {
        "run": final_run,
        "parent_run_id": run_id,
        "total_alerts": total_alerts,
        "videos": results,
    }
