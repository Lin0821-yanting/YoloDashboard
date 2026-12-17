from contextlib import asynccontextmanager
import threading

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import APP_NAME, APP_VERSION, FRONTEND_DIST_DIR, ensure_directories
from app.database import init_db, mark_orphaned_runs_interrupted
from app.engine.inference import get_compute_device_info
from app.routers import dataset, evaluation, image, projects, rules, runs, videos, ws


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_directories()
    init_db()
    mark_orphaned_runs_interrupted()
    # Pre-warm torch/CUDA device inspection asynchronously so first /api/health is instant
    threading.Thread(target=get_compute_device_info, daemon=True).start()
    yield


app = FastAPI(title=APP_NAME, version=APP_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:8000",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects.router)
app.include_router(rules.router)
app.include_router(runs.router)
app.include_router(videos.router)
app.include_router(evaluation.router)
app.include_router(image.router)
app.include_router(dataset.router)
app.include_router(ws.router)


@app.get("/api/health")
def api_health():
    return {
        "name": APP_NAME,
        "version": APP_VERSION,
        "status": "ok",
        "device_info": get_compute_device_info(),
    }


if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            raise HTTPException(status_code=404, detail="Not found")
        dist_root = FRONTEND_DIST_DIR.resolve()
        target = (FRONTEND_DIST_DIR / full_path).resolve()
        if target.is_relative_to(dist_root) and target.is_file():
            return FileResponse(str(target))
        index = FRONTEND_DIST_DIR / "index.html"
        if index.exists():
            return FileResponse(str(index))
        return {"name": APP_NAME, "version": APP_VERSION}
