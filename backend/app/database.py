import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

import app.config as app_config

_db_lock = threading.Lock()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_connection(db_path: Optional[Path] = None) -> sqlite3.Connection:
    app_config.ensure_directories()
    conn = sqlite3.connect(str(db_path or app_config.DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


@contextmanager
def db_session(db_path: Optional[Path] = None) -> Iterator[sqlite3.Connection]:
    with _db_lock:
        conn = get_connection(db_path)
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def init_db(db_path: Optional[Path] = None) -> None:
    with db_session(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                model_path TEXT NOT NULL,
                source_type TEXT NOT NULL,
                source_uri TEXT NOT NULL,
                rois_json TEXT NOT NULL DEFAULT '[]',
                rules_json TEXT NOT NULL DEFAULT '[]',
                conf_threshold REAL NOT NULL DEFAULT 0.25,
                tracker TEXT NOT NULL DEFAULT 'bytetrack.yaml',
                imgsz INTEGER NOT NULL DEFAULT 640,
                frame_stride INTEGER NOT NULL DEFAULT 1,
                preprocess_ops_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS runs (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                status TEXT NOT NULL,
                mode TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                summary_json TEXT NOT NULL DEFAULT '{}',
                config_snapshot_json TEXT NOT NULL DEFAULT '{}',
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS videos (
                id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                file_path TEXT NOT NULL,
                filename TEXT NOT NULL,
                fps REAL NOT NULL DEFAULT 30.0,
                width INTEGER NOT NULL DEFAULT 0,
                height INTEGER NOT NULL DEFAULT 0,
                total_frames INTEGER NOT NULL DEFAULT 0,
                cache_path TEXT,
                thumbnail_path TEXT,
                alert_count INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'pending',
                summary_json TEXT NOT NULL DEFAULT '{}',
                FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS events (
                id TEXT PRIMARY KEY,
                video_id TEXT NOT NULL,
                rule_id TEXT NOT NULL DEFAULT '',
                rule_name TEXT NOT NULL,
                level TEXT NOT NULL,
                start_frame INTEGER NOT NULL,
                end_frame INTEGER NOT NULL,
                start_sec REAL NOT NULL,
                end_sec REAL NOT NULL,
                message TEXT NOT NULL,
                metrics_json TEXT NOT NULL DEFAULT '{}',
                snapshot_path TEXT,
                FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS ground_truth_events (
                id TEXT PRIMARY KEY,
                video_id TEXT NOT NULL,
                label TEXT NOT NULL DEFAULT 'alert',
                start_sec REAL NOT NULL,
                end_sec REAL NOT NULL,
                start_frame INTEGER NOT NULL DEFAULT 0,
                end_frame INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                FOREIGN KEY (video_id) REFERENCES videos(id) ON DELETE CASCADE
            );
            """
        )
        # Idempotent schema migrations for existing databases
        cols = {r[1] for r in conn.execute("PRAGMA table_info(projects)").fetchall()}
        if "imgsz" not in cols:
            conn.execute("ALTER TABLE projects ADD COLUMN imgsz INTEGER NOT NULL DEFAULT 640")
        if "frame_stride" not in cols:
            conn.execute("ALTER TABLE projects ADD COLUMN frame_stride INTEGER NOT NULL DEFAULT 1")
        if "preprocess_ops_json" not in cols:
            conn.execute("ALTER TABLE projects ADD COLUMN preprocess_ops_json TEXT NOT NULL DEFAULT '[]'")
        run_cols = {r[1] for r in conn.execute("PRAGMA table_info(runs)").fetchall()}
        if "config_snapshot_json" not in run_cols:
            conn.execute("ALTER TABLE runs ADD COLUMN config_snapshot_json TEXT NOT NULL DEFAULT '{}'")
        ev_cols = {r[1] for r in conn.execute("PRAGMA table_info(events)").fetchall()}
        if "rule_id" not in ev_cols:
            conn.execute("ALTER TABLE events ADD COLUMN rule_id TEXT NOT NULL DEFAULT ''")


def _row_to_project(row: sqlite3.Row) -> Dict[str, Any]:
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "model_path": row["model_path"],
        "source_type": row["source_type"],
        "source_uri": row["source_uri"],
        "rois": json.loads(row["rois_json"] or "[]"),
        "rules": json.loads(row["rules_json"] or "[]"),
        "conf_threshold": row["conf_threshold"],
        "tracker": row["tracker"],
        "imgsz": int(row["imgsz"]) if "imgsz" in keys and row["imgsz"] is not None else 640,
        "frame_stride": int(row["frame_stride"]) if "frame_stride" in keys and row["frame_stride"] is not None else 1,
        "preprocess_ops": json.loads(row["preprocess_ops_json"] or "[]") if "preprocess_ops_json" in keys and row["preprocess_ops_json"] else [],
        "created_at": row["created_at"],
    }


def _row_to_run(row: sqlite3.Row) -> Dict[str, Any]:
    keys = row.keys()
    return {
        "id": row["id"],
        "project_id": row["project_id"],
        "status": row["status"],
        "mode": row["mode"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "summary": json.loads(row["summary_json"] or "{}"),
        "config_snapshot": json.loads(row["config_snapshot_json"] or "{}") if "config_snapshot_json" in keys else {},
    }


def _row_to_ground_truth(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "video_id": row["video_id"],
        "label": row["label"],
        "start_sec": float(row["start_sec"]),
        "end_sec": float(row["end_sec"]),
        "start_frame": int(row["start_frame"]),
        "end_frame": int(row["end_frame"]),
        "note": row["note"] or "",
        "created_at": row["created_at"],
    }


def _row_to_video(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "run_id": row["run_id"],
        "file_path": row["file_path"],
        "filename": row["filename"],
        "fps": row["fps"],
        "width": row["width"],
        "height": row["height"],
        "total_frames": row["total_frames"],
        "cache_path": row["cache_path"],
        "thumbnail_path": row["thumbnail_path"],
        "alert_count": row["alert_count"],
        "status": row["status"],
        "summary": json.loads(row["summary_json"] or "{}"),
    }


_RULE_NAME_TO_ID = {
    "ROI 區域侵入與停留警報": "builtin.roi_zone",
    "虛擬越線計數警報": "builtin.line_crossing",
    "類別與數量防抖警報": "builtin.threshold_filter",
    "多物件配對關係檢查": "builtin.object_relation",
}


def infer_rule_id(rule_name: str) -> str:
    return _RULE_NAME_TO_ID.get(rule_name or "", "")


def _row_to_event(row: sqlite3.Row) -> Dict[str, Any]:
    keys = row.keys()
    raw_rid = (row["rule_id"] if "rule_id" in keys else "") or ""
    return {
        "id": row["id"],
        "video_id": row["video_id"],
        "rule_id": raw_rid or infer_rule_id(row["rule_name"]),
        "rule_name": row["rule_name"],
        "level": row["level"],
        "start_frame": row["start_frame"],
        "end_frame": row["end_frame"],
        "start_sec": row["start_sec"],
        "end_sec": row["end_sec"],
        "message": row["message"],
        "metrics": json.loads(row["metrics_json"] or "{}"),
        "snapshot_path": row["snapshot_path"],
    }


# --- Project CRUD ---

def list_projects(db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute("SELECT * FROM projects ORDER BY created_at DESC").fetchall()
        return [_row_to_project(r) for r in rows]


def get_project(project_id: str, db_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        return _row_to_project(row) if row else None


def create_project(data: Dict[str, Any], db_path: Optional[Path] = None) -> Dict[str, Any]:
    project_id = data.get("id") or str(uuid.uuid4())
    created_at = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO projects (id, name, model_path, source_type, source_uri, rois_json, rules_json, conf_threshold, tracker, imgsz, frame_stride, preprocess_ops_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                project_id,
                data["name"],
                data["model_path"],
                data["source_type"],
                data["source_uri"],
                json.dumps(data.get("rois", []), ensure_ascii=False),
                json.dumps(data.get("rules", []), ensure_ascii=False),
                float(data.get("conf_threshold", 0.25)),
                data.get("tracker", "bytetrack.yaml"),
                int(data.get("imgsz", 640)),
                max(1, int(data.get("frame_stride", 1))),
                json.dumps(data.get("preprocess_ops", []), ensure_ascii=False),
                created_at,
            ),
        )
    return get_project(project_id, db_path)  # type: ignore[return-value]


def update_project(project_id: str, patch: Dict[str, Any], db_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    existing = get_project(project_id, db_path)
    if not existing:
        return None
    fields = {
        "name": patch.get("name", existing["name"]),
        "model_path": patch.get("model_path", existing["model_path"]),
        "source_type": patch.get("source_type", existing["source_type"]),
        "source_uri": patch.get("source_uri", existing["source_uri"]),
        "rois_json": json.dumps(patch["rois"] if "rois" in patch else existing["rois"], ensure_ascii=False),
        "rules_json": json.dumps(patch["rules"] if "rules" in patch else existing["rules"], ensure_ascii=False),
        "conf_threshold": float(patch.get("conf_threshold", existing["conf_threshold"])),
        "tracker": patch.get("tracker", existing["tracker"]),
        "imgsz": int(patch.get("imgsz", existing.get("imgsz", 640))),
        "frame_stride": max(1, int(patch.get("frame_stride", existing.get("frame_stride", 1)))),
        "preprocess_ops_json": json.dumps(
            patch["preprocess_ops"] if "preprocess_ops" in patch else existing.get("preprocess_ops", []),
            ensure_ascii=False,
        ),
    }
    with db_session(db_path) as conn:
        conn.execute(
            """
            UPDATE projects
            SET name = ?, model_path = ?, source_type = ?, source_uri = ?, rois_json = ?, rules_json = ?, conf_threshold = ?, tracker = ?, imgsz = ?, frame_stride = ?, preprocess_ops_json = ?
            WHERE id = ?
            """,
            (
                fields["name"],
                fields["model_path"],
                fields["source_type"],
                fields["source_uri"],
                fields["rois_json"],
                fields["rules_json"],
                fields["conf_threshold"],
                fields["tracker"],
                fields["imgsz"],
                fields["frame_stride"],
                fields["preprocess_ops_json"],
                project_id,
            ),
        )
    return get_project(project_id, db_path)


def delete_project_with_cleanup(project_id: str, db_path: Optional[Path] = None) -> Dict[str, Any]:
    """Delete a project and remove unreferenced cache/thumbnail/export/upload files on disk."""
    with db_session(db_path) as conn:
        proj = conn.execute("SELECT source_uri FROM projects WHERE id = ?", (project_id,)).fetchone()
        if not proj:
            return {"deleted": False, "deleted_files": 0}
        source_uri = proj["source_uri"]

        v_rows = conn.execute(
            """
            SELECT v.id, v.cache_path, v.thumbnail_path
            FROM videos v
            JOIN runs r ON r.id = v.run_id
            WHERE r.project_id = ?
            """,
            (project_id,),
        ).fetchall()
        e_rows = conn.execute(
            """
            SELECT e.snapshot_path
            FROM events e
            JOIN videos v ON v.id = e.video_id
            JOIN runs r ON r.id = v.run_id
            WHERE r.project_id = ? AND e.snapshot_path IS NOT NULL
            """,
            (project_id,),
        ).fetchall()

        video_ids = [r["id"] for r in v_rows]
        candidate_paths = set()
        for r in v_rows:
            if r["cache_path"]:
                candidate_paths.add(r["cache_path"])
            if r["thumbnail_path"]:
                candidate_paths.add(r["thumbnail_path"])
        for r in e_rows:
            if r["snapshot_path"]:
                candidate_paths.add(r["snapshot_path"])

        cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        deleted = cur.rowcount > 0
        if not deleted:
            return {"deleted": False, "deleted_files": 0}

        remaining_refs = {
            r[0] for r in conn.execute("SELECT cache_path FROM videos WHERE cache_path IS NOT NULL").fetchall()
        } | {
            r[0] for r in conn.execute("SELECT thumbnail_path FROM videos WHERE thumbnail_path IS NOT NULL").fetchall()
        } | {
            r[0] for r in conn.execute("SELECT snapshot_path FROM events WHERE snapshot_path IS NOT NULL").fetchall()
        }
        remaining_sources = {r[0] for r in conn.execute("SELECT source_uri FROM projects").fetchall()}

    deleted_files = 0
    for raw_path in candidate_paths:
        if raw_path in remaining_refs:
            continue
        try:
            p = Path(raw_path)
            if p.exists() and p.is_file():
                p.unlink()
                deleted_files += 1
        except OSError:
            pass

    if app_config.EXPORTS_DIR.exists():
        for vid in video_ids:
            for pattern in (f"annotated_{vid[:8]}*.mp4", f"alert_{vid[:8]}_*.mp4"):
                for exp in app_config.EXPORTS_DIR.glob(pattern):
                    try:
                        exp.unlink()
                        deleted_files += 1
                    except OSError:
                        pass

    # Clean project upload folder if created under UPLOADS_DIR and not referenced elsewhere
    if source_uri and source_uri not in remaining_sources:
        try:
            src_p = Path(source_uri).resolve()
            uploads_root = app_config.UPLOADS_DIR.resolve()
            if src_p.is_relative_to(uploads_root) and src_p != uploads_root:
                target_dir = src_p if src_p.name.startswith("project_") else src_p.parent
                if target_dir.is_relative_to(uploads_root) and target_dir != uploads_root and target_dir.exists():
                    import shutil

                    shutil.rmtree(target_dir, ignore_errors=True)
                    deleted_files += 1
        except OSError:
            pass

    return {"deleted": True, "deleted_files": deleted_files}


def delete_project(project_id: str, db_path: Optional[Path] = None) -> bool:
    return bool(delete_project_with_cleanup(project_id, db_path=db_path)["deleted"])


def copy_ground_truth_to_video(
    src_video_id: str,
    dst_video_id: str,
    db_path: Optional[Path] = None,
) -> int:
    """Clone ground truth events from a parent run's video to a recomputed run's video."""
    now = utc_now_iso()
    copied = 0
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT label, start_sec, end_sec, start_frame, end_frame, note FROM ground_truth_events WHERE video_id = ?",
            (src_video_id,),
        ).fetchall()
        for r in rows:
            conn.execute(
                """
                INSERT INTO ground_truth_events (id, video_id, label, start_sec, end_sec, start_frame, end_frame, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    dst_video_id,
                    r["label"],
                    float(r["start_sec"]),
                    float(r["end_sec"]),
                    int(r["start_frame"]),
                    int(r["end_frame"]),
                    r["note"] or "",
                    now,
                ),
            )
            copied += 1
    return copied


# --- Run CRUD ---

def create_run(
    project_id: str,
    mode: str,
    status: str = "running",
    config_snapshot: Optional[Dict[str, Any]] = None,
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    run_id = str(uuid.uuid4())
    started_at = utc_now_iso()
    snap_json = json.dumps(config_snapshot or {}, ensure_ascii=False)
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO runs (id, project_id, status, mode, started_at, summary_json, config_snapshot_json)
            VALUES (?, ?, ?, ?, ?, '{}', ?)
            """,
            (run_id, project_id, status, mode, started_at, snap_json),
        )
    return get_run(run_id, db_path)  # type: ignore[return-value]


def get_run(run_id: str, db_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
        return _row_to_run(row) if row else None


def list_runs(project_id: Optional[str] = None, db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        if project_id:
            rows = conn.execute(
                "SELECT * FROM runs WHERE project_id = ? ORDER BY started_at DESC",
                (project_id,),
            ).fetchall()
        else:
            rows = conn.execute("SELECT * FROM runs ORDER BY started_at DESC").fetchall()
        return [_row_to_run(r) for r in rows]


def update_run(
    run_id: str,
    status: Optional[str] = None,
    finished_at: Optional[str] = None,
    summary: Optional[Dict[str, Any]] = None,
    config_snapshot: Optional[Dict[str, Any]] = None,
    db_path: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    existing = get_run(run_id, db_path)
    if not existing:
        return None
    with db_session(db_path) as conn:
        conn.execute(
            """
            UPDATE runs
            SET status = ?, finished_at = ?, summary_json = ?, config_snapshot_json = ?
            WHERE id = ?
            """,
            (
                status if status is not None else existing["status"],
                finished_at if finished_at is not None else existing["finished_at"],
                json.dumps(summary if summary is not None else existing["summary"], ensure_ascii=False),
                json.dumps(
                    config_snapshot if config_snapshot is not None else existing.get("config_snapshot", {}),
                    ensure_ascii=False,
                ),
                run_id,
            ),
        )
    return get_run(run_id, db_path)


def mark_orphaned_runs_interrupted(db_path: Optional[Path] = None) -> int:
    """Reconcile any leftover running/paused runs after server restart/crash so states never stick."""
    now = utc_now_iso()
    with db_session(db_path) as conn:
        cur = conn.execute(
            """
            UPDATE runs
            SET status = 'interrupted', finished_at = COALESCE(finished_at, ?)
            WHERE status IN ('running', 'paused')
            """,
            (now,),
        )
        conn.execute(
            """
            UPDATE videos
            SET status = 'interrupted'
            WHERE status IN ('running', 'pending')
            """
        )
        return int(cur.rowcount or 0)


# --- Video & Event CRUD ---

def create_video(data: Dict[str, Any], db_path: Optional[Path] = None) -> Dict[str, Any]:
    video_id = data.get("id") or str(uuid.uuid4())
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO videos (id, run_id, file_path, filename, fps, width, height, total_frames, cache_path, thumbnail_path, alert_count, status, summary_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                video_id,
                data["run_id"],
                data["file_path"],
                data["filename"],
                float(data.get("fps", 30.0)),
                int(data.get("width", 0)),
                int(data.get("height", 0)),
                int(data.get("total_frames", 0)),
                data.get("cache_path"),
                data.get("thumbnail_path"),
                int(data.get("alert_count", 0)),
                data.get("status", "pending"),
                json.dumps(data.get("summary", {}), ensure_ascii=False),
            ),
        )
    return get_video(video_id, db_path)  # type: ignore[return-value]


def get_video(video_id: str, db_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM videos WHERE id = ?", (video_id,)).fetchone()
        return _row_to_video(row) if row else None


def list_videos(run_id: str, only_alerts: bool = False, db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        if only_alerts:
            rows = conn.execute(
                "SELECT * FROM videos WHERE run_id = ? AND alert_count > 0 ORDER BY alert_count DESC, filename ASC",
                (run_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM videos WHERE run_id = ? ORDER BY filename ASC",
                (run_id,),
            ).fetchall()
        return [_row_to_video(r) for r in rows]


def update_video(video_id: str, patch: Dict[str, Any], db_path: Optional[Path] = None) -> Optional[Dict[str, Any]]:
    existing = get_video(video_id, db_path)
    if not existing:
        return None
    with db_session(db_path) as conn:
        conn.execute(
            """
            UPDATE videos
            SET fps = ?, width = ?, height = ?, total_frames = ?, cache_path = ?, thumbnail_path = ?, alert_count = ?, status = ?, summary_json = ?
            WHERE id = ?
            """,
            (
                float(patch.get("fps", existing["fps"])),
                int(patch.get("width", existing["width"])),
                int(patch.get("height", existing["height"])),
                int(patch.get("total_frames", existing["total_frames"])),
                patch.get("cache_path", existing["cache_path"]),
                patch.get("thumbnail_path", existing["thumbnail_path"]),
                int(patch.get("alert_count", existing["alert_count"])),
                patch.get("status", existing["status"]),
                json.dumps(patch.get("summary", existing["summary"]), ensure_ascii=False),
                video_id,
            ),
        )
    return get_video(video_id, db_path)


def replace_video_events(video_id: str, events: List[Dict[str, Any]], db_path: Optional[Path] = None) -> None:
    with db_session(db_path) as conn:
        conn.execute("DELETE FROM events WHERE video_id = ?", (video_id,))
        for ev in events:
            rid = ev.get("rule_id") or infer_rule_id(ev["rule_name"])
            conn.execute(
                """
                INSERT INTO events (id, video_id, rule_id, rule_name, level, start_frame, end_frame, start_sec, end_sec, message, metrics_json, snapshot_path)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ev.get("id") or str(uuid.uuid4()),
                    video_id,
                    rid,
                    ev["rule_name"],
                    ev["level"],
                    int(ev["start_frame"]),
                    int(ev["end_frame"]),
                    float(ev["start_sec"]),
                    float(ev["end_sec"]),
                    ev.get("message", ""),
                    json.dumps(ev.get("metrics", {}), ensure_ascii=False),
                    ev.get("snapshot_path"),
                ),
            )


def list_events(video_id: str, db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM events WHERE video_id = ? ORDER BY start_frame ASC",
            (video_id,),
        ).fetchall()
        return [_row_to_event(r) for r in rows]


# --- Ground Truth Annotation CRUD (Workstream A2) ---

def list_ground_truth(video_id: str, db_path: Optional[Path] = None) -> List[Dict[str, Any]]:
    with db_session(db_path) as conn:
        rows = conn.execute(
            "SELECT * FROM ground_truth_events WHERE video_id = ? ORDER BY start_sec ASC, start_frame ASC",
            (video_id,),
        ).fetchall()
        return [_row_to_ground_truth(r) for r in rows]


def add_ground_truth(
    video_id: str,
    start_sec: float,
    end_sec: float,
    label: str = "alert",
    start_frame: int = 0,
    end_frame: int = 0,
    note: str = "",
    db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    gt_id = str(uuid.uuid4())
    s_sec = max(0.0, min(float(start_sec), float(end_sec)))
    e_sec = max(s_sec, float(end_sec))
    created_at = utc_now_iso()
    with db_session(db_path) as conn:
        conn.execute(
            """
            INSERT INTO ground_truth_events (id, video_id, label, start_sec, end_sec, start_frame, end_frame, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (gt_id, video_id, label, s_sec, e_sec, int(start_frame), int(end_frame), note, created_at),
        )
        row = conn.execute("SELECT * FROM ground_truth_events WHERE id = ?", (gt_id,)).fetchone()
        return _row_to_ground_truth(row)


def update_ground_truth(
    gt_id: str,
    label: Optional[str] = None,
    note: Optional[str] = None,
    db_path: Optional[Path] = None,
) -> Optional[Dict[str, Any]]:
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM ground_truth_events WHERE id = ?", (gt_id,)).fetchone()
        if not row:
            return None
        next_label = row["label"] if label is None else str(label)
        next_note = row["note"] if note is None else str(note)
        conn.execute(
            "UPDATE ground_truth_events SET label = ?, note = ? WHERE id = ?",
            (next_label, next_note, gt_id),
        )
        updated = conn.execute("SELECT * FROM ground_truth_events WHERE id = ?", (gt_id,)).fetchone()
        return _row_to_ground_truth(updated)


def delete_ground_truth(gt_id: str, db_path: Optional[Path] = None) -> bool:
    with db_session(db_path) as conn:
        cur = conn.execute("DELETE FROM ground_truth_events WHERE id = ?", (gt_id,))
        return cur.rowcount > 0
