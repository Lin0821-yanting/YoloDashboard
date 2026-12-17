from pathlib import Path

APP_NAME = "YoloDashboard"
APP_VERSION = "0.11.1"

# Project root: c:\Users\a0905\vibe-coding\YoloDashboard
BASE_DIR = Path(__file__).resolve().parent.parent.parent
BACKEND_DIR = BASE_DIR / "backend"
FRONTEND_DIST_DIR = BASE_DIR / "frontend" / "dist"
RULES_DIR = BASE_DIR / "rules"
DATA_DIR = BASE_DIR / "data"
CACHE_DIR = DATA_DIR / "cache"
THUMBNAILS_DIR = DATA_DIR / "thumbnails"
EXPORTS_DIR = DATA_DIR / "exports"
UPLOADS_DIR = DATA_DIR / "uploads"
DATASETS_DIR = DATA_DIR / "datasets"
DB_PATH = DATA_DIR / "yolo_dashboard.db"

VIDEO_EXTENSIONS = {".mp4", ".avi", ".mov", ".mkv", ".wmv", ".m4v", ".webm"}


def ensure_directories() -> None:
    for d in (RULES_DIR, DATA_DIR, CACHE_DIR, THUMBNAILS_DIR, EXPORTS_DIR, UPLOADS_DIR, DATASETS_DIR):
        d.mkdir(parents=True, exist_ok=True)
