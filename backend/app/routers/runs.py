from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.database import get_project, get_run, list_runs, list_videos, update_project, update_run, utc_now_iso
from app.engine.cache import recompute_video_from_cache
from app.engine.runner import _build_project_snapshot, run_manager
from app.rules.loader import rule_registry

router = APIRouter(prefix="/api/runs", tags=["runs"])


class RecomputeRunRequest(BaseModel):
    rule_id: Optional[str] = None
    params: Optional[Dict[str, Any]] = None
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
    """Re-evaluate all videos in a run using cached detections without re-running YOLO."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise HTTPException(status_code=404, detail="Run not found")
    project = get_project(run_rec["project_id"])
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")

    if payload and payload.rule_id and payload.params is not None:
        rules_cfg = list(project.get("rules", []))
        for cfg in rules_cfg:
            if cfg.get("rule_id") == payload.rule_id:
                cfg.setdefault("params", {}).update(payload.params)
        project["rules"] = rules_cfg
        if payload.sync_project:
            update_project(project["id"], {"rules": rules_cfg})

    rule_registry.reload()
    videos = list_videos(run_id)
    total_alerts = 0
    results = []
    for v in videos:
        res = recompute_video_from_cache(v, project, rule_registry)
        total_alerts += res["alert_count"]
        results.append(res)

    updated = update_run(
        run_id,
        finished_at=run_rec.get("finished_at") or utc_now_iso(),
        summary={"video_count": len(videos), "total_alerts": total_alerts, "recomputed_at": utc_now_iso()},
        config_snapshot=_build_project_snapshot(project),
    )
    return {
        "run": updated,
        "total_alerts": total_alerts,
        "videos": results,
    }
