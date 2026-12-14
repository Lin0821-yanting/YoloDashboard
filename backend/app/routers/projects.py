from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app.config import VIDEO_EXTENSIONS
from app.database import create_project, delete_project, get_project, list_projects, update_project
from app.engine.runner import run_manager

router = APIRouter(prefix="/api/projects", tags=["projects"])


class ProjectCreate(BaseModel):
    name: str
    model_path: str
    source_type: str = Field(..., pattern="^(video|folder|webcam|rtsp)$")
    source_uri: str
    rois: List[Dict[str, Any]] = Field(default_factory=list)
    rules: List[Dict[str, Any]] = Field(default_factory=list)
    conf_threshold: float = 0.25
    tracker: str = "bytetrack.yaml"


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    model_path: Optional[str] = None
    source_type: Optional[str] = None
    source_uri: Optional[str] = None
    rois: Optional[List[Dict[str, Any]]] = None
    rules: Optional[List[Dict[str, Any]]] = None
    conf_threshold: Optional[float] = None
    tracker: Optional[str] = None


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
    proj = update_project(project_id, patch)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    # Sync active live session if any
    if "rois" in patch:
        for run_sess in list(run_manager._sessions.values()):
            if run_sess.project.get("id") == project_id:
                run_sess.update_rois(proj["rois"])
    return {"project": proj}


@router.delete("/{project_id}")
def api_delete_project(project_id: str):
    ok = delete_project(project_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Project not found")
    return {"deleted": True}


@router.get("/utils/inspect-path")
def api_inspect_path(path: str):
    p = Path(path.strip())
    if not p.exists():
        return {"exists": False, "is_file": False, "is_dir": False, "video_count": 0}
    if p.is_file():
        return {"exists": True, "is_file": True, "is_dir": False, "video_count": 1 if p.suffix.lower() in VIDEO_EXTENSIONS else 0}
    videos = [f.name for f in sorted(p.iterdir()) if f.is_file() and f.suffix.lower() in VIDEO_EXTENSIONS]
    return {"exists": True, "is_file": False, "is_dir": True, "video_count": len(videos), "sample_files": videos[:10]}
