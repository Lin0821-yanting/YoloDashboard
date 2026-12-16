from contextlib import asynccontextmanager
import threading

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import APP_NAME, APP_VERSION, FRONTEND_DIST_DIR, ensure_directories
from app.database import init_db
from app.engine.inference import get_compute_device_info
from app.routers import image, projects, rules, runs, videos, ws


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_directories()
    init_db()
    # Pre-warm torch/CUDA device inspection asynchronously so first /api/health is instant
    threading.Thread(target=get_compute_device_info, daemon=True).start()
    yield


app = FastAPI(title=APP_NAME, version=APP_VERSION, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects.router)
app.include_router(rules.router)
app.include_router(runs.router)
app.include_router(videos.router)
app.include_router(image.router)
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
            return {"detail": "Not found"}
        target = FRONTEND_DIST_DIR / full_path
        if target.is_file():
            return FileResponse(str(target))
        index = FRONTEND_DIST_DIR / "index.html"
        if index.exists():
            return FileResponse(str(index))
        return {"name": APP_NAME, "version": APP_VERSION}
