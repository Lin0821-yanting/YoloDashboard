import sys
from pathlib import Path
import time

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import app.config as app_config
from app.database import init_db
from app.engine.inference import inference_engine
from app.main import app
from app.rules.base import Detection, FrameContext
from app.rules.builtin import LineCrossingRule, ObjectRelationRule, RoiZoneRule, ThresholdFilterRule
from app.rules.loader import RuleRegistry


@pytest.fixture()
def isolated_env(tmp_path, monkeypatch):
    data_dir = tmp_path / "data"
    cache_dir = data_dir / "cache"
    thumbs_dir = data_dir / "thumbnails"
    exports_dir = data_dir / "exports"
    datasets_dir = data_dir / "datasets"
    db_path = data_dir / "test.db"

    monkeypatch.setattr(app_config, "DATA_DIR", data_dir)
    monkeypatch.setattr(app_config, "CACHE_DIR", cache_dir)
    monkeypatch.setattr(app_config, "THUMBNAILS_DIR", thumbs_dir)
    monkeypatch.setattr(app_config, "EXPORTS_DIR", exports_dir)
    monkeypatch.setattr(app_config, "DATASETS_DIR", datasets_dir)
    monkeypatch.setattr(app_config, "DB_PATH", db_path)

    init_db(db_path)
    return tmp_path


def _make_sample_video(path: Path, num_frames: int = 15, fps: float = 10.0) -> Path:
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(path), fourcc, fps, (320, 240))
    for i in range(num_frames):
        frame = np.zeros((240, 320, 3), dtype=np.uint8)
        cv2.putText(frame, f"F{i}", (20, 50), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 0), 2)
        writer.write(frame)
    writer.release()
    return path


def test_rule_sdk_and_builtin_rules():
    rois = [
        {"id": "zone_a", "name": "zone_a", "type": "polygon", "points": [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]},
        {"id": "line_1", "name": "line_1", "type": "line", "points": [[0.5, 0.0], [0.5, 1.0]]},
    ]

    # 1. ThresholdFilterRule debounce
    thr_rule = ThresholdFilterRule(params={"target_classes": "person", "min_conf": 0.5, "min_count": 1, "consecutive_frames": 2})
    state = {}
    det_person = Detection(cls_id=0, cls_name="person", conf=0.85, bbox=(100, 100, 160, 200), track_id=1)

    r1 = thr_rule.on_frame(FrameContext(0, 0.0, 10.0, 320, 240, [det_person], rois, state))
    assert r1.triggered is False
    r2 = thr_rule.on_frame(FrameContext(1, 0.1, 10.0, 320, 240, [det_person], rois, state))
    assert r2.triggered is True

    # 2. RoiZoneRule dwell
    roi_rule = RoiZoneRule(params={"roi_name": "zone_a", "target_classes": "person", "min_conf": 0.3, "dwell_seconds": 0.15})
    roi_state = {}
    r_roi_1 = roi_rule.on_frame(FrameContext(0, 0.0, 10.0, 320, 240, [det_person], rois, roi_state))
    assert r_roi_1.triggered is False
    r_roi_2 = roi_rule.on_frame(FrameContext(1, 0.1, 10.0, 320, 240, [det_person], rois, roi_state))
    assert r_roi_2.triggered is True

    # 3. LineCrossingRule
    line_rule = LineCrossingRule(params={"line_name": "line_1", "target_classes": "person", "min_conf": 0.3})
    line_state = {}
    left_p = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(100, 80, 140, 160), track_id=42)
    right_p = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(180, 80, 220, 160), track_id=42)
    assert line_rule.on_frame(FrameContext(0, 0.0, 10.0, 320, 240, [left_p], rois, line_state)).triggered is False
    crossed = line_rule.on_frame(FrameContext(1, 0.1, 10.0, 320, 240, [right_p], rois, line_state))
    assert crossed.triggered is True
    assert crossed.metrics["total_cross"] == 1

    # 4. ObjectRelationRule (person without helmet)
    rel_rule = ObjectRelationRule(params={"primary_class": "person", "required_class": "helmet", "dwell_seconds": 0.15})
    rel_state = {}
    assert rel_rule.on_frame(FrameContext(0, 0.0, 10.0, 320, 240, [det_person], rois, rel_state)).triggered is False
    assert rel_rule.on_frame(FrameContext(1, 0.1, 10.0, 320, 240, [det_person], rois, rel_state)).triggered is True


def test_custom_rule_hot_reload(tmp_path):
    rules_dir = tmp_path / "rules"
    rules_dir.mkdir()
    rule_file = rules_dir / "my_rule.py"
    rule_file.write_text(
        """
from app.rules.base import BaseRule, FrameContext, RuleResult

class CustomTestRule(BaseRule):
    rule_id = "custom.my_test"
    name = "MyTestV1"
    params = {"threshold": 2}
    def on_frame(self, ctx: FrameContext) -> RuleResult:
        return RuleResult(triggered=len(ctx.detections) >= self.params["threshold"], level="alert")
""",
        encoding="utf-8",
    )
    reg = RuleRegistry(rules_dir=rules_dir)
    ids = {r["rule_id"]: r["name"] for r in reg.list_rules()}
    assert ids.get("custom.my_test") == "MyTestV1"

    # Modify custom rule and hot-reload
    rule_file.write_text(
        """
from app.rules.base import BaseRule, FrameContext, RuleResult

class CustomTestRule(BaseRule):
    rule_id = "custom.my_test"
    name = "MyTestV2"
    params = {"threshold": 1}
    def on_frame(self, ctx: FrameContext) -> RuleResult:
        return RuleResult(triggered=len(ctx.detections) >= self.params["threshold"], level="alert")
""",
        encoding="utf-8",
    )
    reg.reload()
    ids2 = {r["rule_id"]: r["name"] for r in reg.list_rules()}
    assert ids2.get("custom.my_test") == "MyTestV2"


def test_end_to_end_batch_run_ws_and_recompute(isolated_env, monkeypatch):
    video_dir = isolated_env / "videos"
    video_dir.mkdir()
    _make_sample_video(video_dir / "clip_alert.mp4", num_frames=10, fps=10.0)
    _make_sample_video(video_dir / "clip_ok.mp4", num_frames=10, fps=10.0)

    # Mock inference_engine so test runs fast without needing a real .pt file
    frame_counter = {"n": 0}

    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        frame_counter["n"] += 1
        # clip_alert.mp4 gets 10 frames (first 10 calls) with a person; clip_ok.mp4 gets no detections
        if frame_counter["n"] <= 10:
            return [Detection(cls_id=0, cls_name="person", conf=0.92, bbox=(80.0, 60.0, 180.0, 200.0), track_id=1)]
        return []

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    with TestClient(app) as client:
        health = client.get("/api/health").json()
        assert health["version"] == app_config.APP_VERSION
        assert "device_info" in health
        assert len(client.get("/api/rules").json()["rules"]) >= 4

        # Create project
        proj_res = client.post(
            "/api/projects",
            json={
                "name": "Test Batch Project",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rois": [],
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 1, "consecutive_frames": 3},
                    }
                ],
                "conf_threshold": 0.25,
                "tracker": "bytetrack.yaml",
            },
        )
        assert proj_res.status_code == 200
        project_id = proj_res.json()["project"]["id"]

        # Start run
        run_res = client.post("/api/runs/start", json={"project_id": project_id})
        assert run_res.status_code == 200
        run_id = run_res.json()["run"]["id"]

        # Wait for batch worker completion
        for _ in range(50):
            r = client.get(f"/api/runs/{run_id}").json()["run"]
            if r["status"] in ("completed", "failed"):
                break
            time.sleep(0.1)
        assert r["status"] == "completed"

        # Check Batch Wall filter
        all_videos = client.get(f"/api/runs/{run_id}/videos").json()["videos"]
        alert_videos = client.get(f"/api/runs/{run_id}/videos?only_alerts=true").json()["videos"]
        assert len(all_videos) == 2
        assert len(alert_videos) == 1
        assert alert_videos[0]["filename"] == "clip_alert.mp4"
        assert alert_videos[0]["alert_count"] == 1

        # Playback & streaming endpoints
        vid_id = alert_videos[0]["id"]
        pb = client.get(f"/api/videos/{vid_id}/playback").json()
        assert len(pb["frames"]) == 10
        assert len(pb["events"]) == 1

        pb_slice = client.get(f"/api/videos/{vid_id}/playback?offset=2&limit=4").json()
        assert len(pb_slice["frames"]) == 4
        assert pb_slice["offset"] == 2
        assert pb_slice["has_more"] is True
        assert pb_slice["frames"][0]["frame_idx"] == 2

        stream_res = client.get(f"/api/videos/{vid_id}/stream", headers={"Range": "bytes=0-100"})
        assert stream_res.status_code == 206

        frame_res = client.get(f"/api/videos/{vid_id}/frame/0")
        assert frame_res.status_code == 200
        assert frame_res.headers["content-type"].startswith("image/jpeg")

        csv_res = client.get(f"/api/runs/{run_id}/export-csv")
        assert csv_res.status_code == 200
        assert "clip_alert.mp4" in csv_res.text

        # Recompute without rerunning YOLO: raise min_count to 2 -> alerts should become 0!
        client.patch(
            f"/api/projects/{project_id}",
            json={
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 2, "consecutive_frames": 3},
                    }
                ]
            },
        )
        recomp = client.post(f"/api/runs/{run_id}/recompute").json()
        new_run_id = recomp["run"]["id"]
        assert new_run_id != run_id
        assert recomp["parent_run_id"] == run_id
        assert recomp["total_alerts"] == 0
        assert len(client.get(f"/api/runs/{new_run_id}/videos?only_alerts=true").json()["videos"]) == 0
        # Original run snapshot & alert count must remain immutable
        assert len(client.get(f"/api/runs/{run_id}/videos?only_alerts=true").json()["videos"]) == 1
        orig_run = client.get(f"/api/runs/{run_id}").json()["run"]
        assert orig_run["config_snapshot"]["rules"][0]["params"]["min_count"] == 1


def test_image_ops_and_predict_endpoints(isolated_env, monkeypatch):
    from app.engine.image_ops import apply_image_pipeline

    img = np.zeros((120, 160, 3), dtype=np.uint8)
    cv2.rectangle(img, (30, 30), (120, 90), (200, 180, 100), -1)

    processed = apply_image_pipeline(
        img,
        [
            {"op": "gaussian_blur", "enabled": True, "params": {"kernel_size": 5, "sigma": 0}},
            {"op": "sharpen", "enabled": True, "params": {"strength": 1.2}},
            {"op": "erode", "enabled": True, "params": {"kernel_size": 3, "iterations": 1}},
            {"op": "dilate", "enabled": True, "params": {"kernel_size": 3, "iterations": 1}},
            {"op": "clahe", "enabled": True, "params": {"clip_limit": 2.0, "tile_size": 8}},
        ],
    )
    assert processed.shape == img.shape

    class FakeTensor:
        def __init__(self, data):
            self._data = data

        def cpu(self):
            return self

        def tolist(self):
            return self._data

    class FakeBoxes:
        xyxy = FakeTensor([[20.0, 20.0, 110.0, 85.0]])
        conf = FakeTensor([0.91])
        cls = FakeTensor([0])

        def __len__(self):
            return 1

    class FakeMasks:
        xy = [np.array([[20, 20], [110, 20], [110, 85], [20, 85]], dtype=np.float32)]

    class FakeResult:
        names = {0: "person"}
        boxes = FakeBoxes()
        masks = FakeMasks()

        def plot(self):
            return img.copy()

    class FakeModel:
        names = {0: "person"}

        def predict(self, *args, **kwargs):
            return [FakeResult()]

    monkeypatch.setattr(inference_engine, "get_model", lambda path, session_key=None: FakeModel())

    ok, png_buf = cv2.imencode(".png", img)
    assert ok

    with TestClient(app) as client:
        models_res = client.get("/api/image/models")
        assert models_res.status_code == 200
        assert "ops_catalog" in models_res.json()

        prev_res = client.post(
            "/api/image/preview-ops",
            files={"file": ("sample.png", png_buf.tobytes(), "image/png")},
            data={"ops_json": '[{"op":"gaussian_blur","enabled":true,"params":{"kernel_size":5}}]'},
        )
        assert prev_res.status_code == 200
        assert prev_res.json()["preprocessed_jpeg_b64"]

        pred_res = client.post(
            "/api/image/predict",
            files={"file": ("sample.png", png_buf.tobytes(), "image/png")},
            data={
                "model_name": "yolo11n-seg.pt",
                "conf": "0.25",
                "iou": "0.45",
                "imgsz": "640",
                "ops_json": '[{"op":"sharpen","enabled":true,"params":{"strength":1.5}}]',
            },
        )
        assert pred_res.status_code == 200
        body = pred_res.json()
        assert body["task"] == "seg"
        assert body["detection_count"] == 1
        assert body["detections"][0]["has_mask"] is True
        assert body["detections"][0]["mask_area_px"] > 0
        assert len(body["detections"][0]["mask_polygon"]) >= 3


def test_quick_video_stream_and_ws(isolated_env, monkeypatch):
    video_path = _make_sample_video(isolated_env / "quick_clip.mp4", num_frames=5, fps=10.0)

    class FakeTensor:
        def __init__(self, data):
            self._data = data

        def cpu(self):
            return self

        def tolist(self):
            return self._data

    class FakeBoxes:
        xyxy = FakeTensor([[10.0, 10.0, 90.0, 90.0]])
        conf = FakeTensor([0.88])
        cls = FakeTensor([0])

        def __len__(self):
            return 1

    class FakeResult:
        names = {0: "car"}
        boxes = FakeBoxes()
        masks = None

        def plot(self):
            return np.zeros((240, 320, 3), dtype=np.uint8)

    class FakeModel:
        names = {0: "car"}

        def predict(self, *args, **kwargs):
            return [FakeResult()]

    monkeypatch.setattr(inference_engine, "get_model", lambda path, session_key=None: FakeModel())

    with TestClient(app) as client:
        with video_path.open("rb") as fh:
            start_res = client.post(
                "/api/image/video/start",
                files={"file": ("quick_clip.mp4", fh, "video/mp4")},
                data={
                    "model_name": "yolo11n.pt",
                    "conf": "0.25",
                    "iou": "0.45",
                    "imgsz": "640",
                    "ops_json": '[{"op":"gaussian_blur","enabled":true,"params":{"kernel_size":3}}]',
                },
            )
        assert start_res.status_code == 200
        sid = start_res.json()["session_id"]

        frames_seen = []
        status_seen = None
        with client.websocket_connect(f"/ws/quick-video/{sid}") as ws:
            for _ in range(20):
                msg = ws.receive_json()
                if msg["type"] == "frame":
                    frames_seen.append(msg)
                elif msg["type"] == "status":
                    status_seen = msg["status"]
                    break
        assert len(frames_seen) >= 1
        assert frames_seen[0]["detection_count"] == 1
        assert "progress_pct" in frames_seen[0]
        assert "eta_sec" in frames_seen[0]
        assert status_seen == "completed"

        # Verify completed video summary, frame replay, and full MP4 download
        sum_res = client.get(f"/api/image/video/{sid}/summary")
        assert sum_res.status_code == 200
        sum_body = sum_res.json()
        assert sum_body["processed_frames"] == 5
        assert sum_body["total_detections"] == 5
        assert sum_body["video_ready"] is True

        frame_res = client.get(f"/api/image/video/{sid}/frame/2?kind=annotated")
        assert frame_res.status_code == 200
        assert len(frame_res.content) > 100

        dl_res = client.get(f"/api/image/video/{sid}/download")
        assert dl_res.status_code == 200
        assert len(dl_res.content) > 500


def test_project_utils_browse_preflight_and_duplicate(isolated_env, monkeypatch):
    video_dir = isolated_env / "src_videos"
    video_dir.mkdir()
    _make_sample_video(video_dir / "v1.mp4", num_frames=6, fps=10.0)

    monkeypatch.setattr(app_config, "UPLOADS_DIR", isolated_env / "uploads")
    monkeypatch.setattr(
        inference_engine,
        "inspect_model",
        lambda path, load_if_missing=False: {
            "model_path": path,
            "resolved_path": path,
            "exists_local": True,
            "is_preset": True,
            "size_mb": 5.2,
            "loaded": True,
            "task": "detect",
            "class_count": 2,
            "classes": [{"id": 0, "name": "person"}, {"id": 1, "name": "car"}],
        },
    )

    with TestClient(app) as client:
        browse = client.get(f"/api/projects/utils/browse?path={video_dir}&mode=video").json()
        assert len(browse["files"]) == 1
        assert browse["files"][0]["name"] == "v1.mp4"

        models = client.get("/api/projects/utils/models").json()
        assert len(models["preset_models"]) >= 4

        pre_ok = client.post(
            "/api/projects/utils/preflight",
            json={
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rois": [],
                "rules": [{"rule_id": "builtin.threshold_filter", "enabled": True, "params": {"target_classes": "person"}}],
                "load_model": True,
            },
        ).json()
        assert pre_ok["ready"] is True
        assert pre_ok["source_meta"]["video_count"] == 1
        assert pre_ok["source_meta"]["preview_jpeg_b64"]

        # Preflight warns when rule targets class missing from model
        pre_warn = client.post(
            "/api/projects/utils/preflight",
            json={
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rois": [],
                "rules": [{"rule_id": "builtin.roi_zone", "enabled": True, "params": {"roi_name": "zone_a", "target_classes": "helmet"}}],
                "load_model": True,
            },
        ).json()
        assert pre_warn["ready"] is True
        assert any(c["status"] == "warn" for c in pre_warn["checks"])

        created = client.post(
            "/api/projects",
            json={
                "name": "Original Proj",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
            },
        ).json()["project"]
        dup = client.post(f"/api/projects/{created['id']}/duplicate").json()["project"]
        assert "複製" in dup["name"]
        assert dup["id"] != created["id"]


def test_demo_project_and_online_rule_editor(isolated_env, monkeypatch):
    import app.routers.rules as rules_router

    rules_dir = isolated_env / "rules"
    rules_dir.mkdir()
    reg = RuleRegistry(rules_dir=rules_dir)
    monkeypatch.setattr(rules_router, "RULES_DIR", rules_dir)
    monkeypatch.setattr(rules_router, "rule_registry", reg)

    with TestClient(app) as client:
        demo_res = client.post("/api/projects/utils/create-demo")
        assert demo_res.status_code == 200
        demo_proj = demo_res.json()["project"]
        assert Path(demo_proj["source_uri"]).exists()
        assert demo_proj["imgsz"] == 480
        assert demo_proj["frame_stride"] == 2

        # Read template for non-existent rule file
        tpl = client.get("/api/rules/file?name=demo_rule.py").json()
        assert tpl["exists"] is False
        assert "class MyCustomRule" in tpl["content"]

        # Reject invalid syntax cleanly
        bad = client.put(
            "/api/rules/file",
            json={"filename": "demo_rule.py", "content": "def broken(:\n"},
        )
        assert bad.status_code == 400

        # Save valid rule and verify hot-reload
        good = client.put(
            "/api/rules/file",
            json={"filename": "demo_rule.py", "content": tpl["content"]},
        )
        assert good.status_code == 200
        assert any(r["rule_id"] == "custom.demo_rule" for r in good.json()["rules"])


def test_speed_settings_and_pause_sync(isolated_env, monkeypatch):
    from app.engine.inference import inference_engine
    from app.rules.base import Detection

    video_dir = isolated_env / "videos_stride"
    video_dir.mkdir()
    _make_sample_video(video_dir / "stride_test.mp4", num_frames=6)

    infer_calls = []

    def tracking_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        infer_calls.append(imgsz)
        time.sleep(0.03)
        return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40.0, 40.0, 120.0, 160.0), track_id=1)]

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", tracking_infer)

    with TestClient(app) as client:
        proj_res = client.post(
            "/api/projects",
            json={
                "name": "Speed Stride Test",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "imgsz": 320,
                "frame_stride": 2,
            },
        )
        assert proj_res.status_code == 200
        proj = proj_res.json()["project"]
        assert proj["imgsz"] == 320
        assert proj["frame_stride"] == 2

        run_id = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        # Immediately send pause while worker runs, verify paused control accepted or run finished cleanly
        ctrl = client.post(f"/api/runs/{run_id}/control", json={"action": "pause"})
        assert ctrl.status_code in (200, 404)
        if ctrl.status_code == 200:
            time.sleep(0.08)
            assert client.post(f"/api/runs/{run_id}/control", json={"action": "resume"}).status_code in (200, 404)

        for _ in range(50):
            r = client.get(f"/api/runs/{run_id}").json()["run"]
            if r["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        assert r["status"] == "completed"
        # 6 frames with frame_stride=2 -> infer called on frames 0, 2, 4 (3 times total) with imgsz=320
        assert len(infer_calls) == 3
        assert all(sz == 320 for sz in infer_calls)


def test_a1_security_isolation_snapshot_and_paused_replay(isolated_env, monkeypatch):
    from app.database import create_run, get_run, mark_orphaned_runs_interrupted
    from app.engine.inference import inference_engine
    from app.engine.runner import RunSession
    from app.rules.base import Detection

    # 1. Session-key isolation check
    slot_a = inference_engine._slot_key("yolo11n.pt", "run-A")
    slot_b = inference_engine._slot_key("yolo11n.pt", "run-B")
    assert slot_a != slot_b

    video_dir = isolated_env / "videos_a1"
    video_dir.mkdir()
    _make_sample_video(video_dir / "a1.mp4", num_frames=8)

    def simple_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40.0, 40.0, 120.0, 160.0), track_id=7)]

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", simple_infer)

    with TestClient(app) as client:
        # 2. Security: reject traversal & forbidden imports in rule editor
        bad_path = client.put("/api/rules/file", json={"filename": "../evil.py", "content": "x = 1"})
        assert bad_path.status_code == 400
        bad_ast = client.put("/api/rules/file", json={"filename": "bad_ast.py", "content": "import subprocess\n"})
        assert bad_ast.status_code == 400

        # 3. Config snapshot immutability when project is edited after a run
        proj = client.post(
            "/api/projects",
            json={
                "name": "Snapshot Proj",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 1, "consecutive_frames": 2},
                    }
                ],
                "imgsz": 480,
                "frame_stride": 2,
            },
        ).json()["project"]

        run_id = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            r = client.get(f"/api/runs/{run_id}").json()["run"]
            if r["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        assert r["status"] == "completed"
        assert r["config_snapshot"]["imgsz"] == 480

        # Mutate project to min_count=5 -> old run's playback MUST still evaluate against snapshot (min_count=1)
        client.patch(
            f"/api/projects/{proj['id']}",
            json={
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 5, "consecutive_frames": 2},
                    }
                ],
                "imgsz": 320,
            },
        )
        vid = client.get(f"/api/runs/{run_id}/videos").json()["videos"][0]
        pb = client.get(f"/api/videos/{vid['id']}/playback").json()
        assert pb["config_snapshot"]["imgsz"] == 480
        assert pb["frames"][-1]["rule_results"][0]["triggered"] is True

        # 4. Paused param replay preserves prior rule state (streak=2 before frame 2 -> lowering threshold keeps triggered)
        fake_run = create_run(proj["id"], "batch", status="paused", config_snapshot=r["config_snapshot"])
        sess = RunSession(fake_run, {**proj, **r["config_snapshot"]})
        sess._paused = True
        sess._history.append(
            {
                "video_id": vid["id"],
                "filename": "a1.mp4",
                "frame_idx": 2,
                "total_frames": 8,
                "t": 0.2,
                "fps": 10.0,
                "actual_fps": 10.0,
                "width": 320,
                "height": 240,
                "frame_jpeg_b64": "",
                "detections": [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40.0, 40.0, 120.0, 160.0), track_id=7).to_dict()],
                "rule_states_before": {"builtin.threshold_filter": {"streak": 2}},
            }
        )
        captured = []
        sess._broadcast = lambda payload: captured.append(payload)
        sess.update_rule_params("builtin.threshold_filter", {"consecutive_frames": 3})
        assert captured and captured[-1]["rule_results"][0]["triggered"] is True

        # 5. Orphaned running/paused run cleanup reconciles cleanly
        orphan = create_run(proj["id"], "batch", status="running")
        cleaned = mark_orphaned_runs_interrupted()
        assert cleaned >= 1
        assert get_run(orphan["id"])["status"] == "interrupted"


def test_a2_a3_a4_a6_eval_sweep_littering_and_export(isolated_env, monkeypatch):
    from app.engine.inference import inference_engine
    from app.rules.base import Detection, FrameContext
    from app.rules.builtin import LitteringRule

    # 1. Workstream A4: LitteringRule unit test (person + bottle -> person leaves -> bottle stationary -> alert)
    litter_rule = LitteringRule(
        params={
            "person_class": "person",
            "trash_classes": "bottle",
            "min_conf": 0.25,
            "assoc_distance_px": 100,
            "separation_px": 120,
            "stationary_px": 25,
            "abandon_seconds": 1.0,
        }
    )
    l_state = {}
    # Frame t=0.0: person and bottle close together (dist ~30px) -> not abandoned yet
    r0 = litter_rule.on_frame(
        FrameContext(
            frame_idx=0,
            timestamp=0.0,
            fps=10.0,
            width=640,
            height=360,
            detections=[
                Detection(0, "person", 0.9, (100, 100, 160, 220), track_id=1),
                Detection(39, "bottle", 0.85, (140, 180, 165, 220), track_id=2),
            ],
            rois=[],
            state=l_state,
        )
    )
    assert r0.triggered is False
    # Frame t=1.5: person walked far away (x=450), bottle stayed stationary -> ALERT!
    r1 = litter_rule.on_frame(
        FrameContext(
            frame_idx=15,
            timestamp=1.5,
            fps=10.0,
            width=640,
            height=360,
            detections=[
                Detection(0, "person", 0.9, (450, 100, 510, 220), track_id=1),
                Detection(39, "bottle", 0.85, (141, 181, 166, 221), track_id=2),
            ],
            rois=[],
            state=l_state,
        )
    )
    assert r1.triggered is True
    assert r1.metrics["abandoned_alerts"] == 1

    # 2. End-to-end A2 Ground Truth, A3 Sweep, A6 Benchmark, B2 Compare Runs, B4 Burned MP4 Export
    video_dir = isolated_env / "videos_eval"
    video_dir.mkdir()
    _make_sample_video(video_dir / "eval_clip.mp4", num_frames=12, fps=10.0)

    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        time.sleep(0.002)
        return [Detection(cls_id=0, cls_name="person", conf=0.85, bbox=(50.0, 50.0, 140.0, 180.0), track_id=1)]

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    with TestClient(app) as client:
        proj = client.post(
            "/api/projects",
            json={
                "name": "Eval & Sweep Proj",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 1, "consecutive_frames": 3},
                    }
                ],
            },
        ).json()["project"]

        run1 = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            if client.get(f"/api/runs/{run1}").json()["run"]["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)

        vid = client.get(f"/api/runs/{run1}/videos").json()["videos"][0]
        # Add Ground Truth interval matching detected event (~0.2s - 1.1s)
        gt_res = client.post(
            f"/api/videos/{vid['id']}/ground-truth",
            json={"label": "alert", "start_sec": 0.2, "end_sec": 1.1, "start_frame": 2, "end_frame": 11, "note": "person appeared"},
        )
        assert gt_res.status_code == 200
        gt_id = gt_res.json()["ground_truth"]["id"]
        assert len(client.get(f"/api/videos/{vid['id']}/ground-truth").json()["ground_truth"]) == 1

        ev_res = client.post(f"/api/runs/{run1}/evaluate").json()
        assert ev_res["tp"] == 1
        assert ev_res["fp"] == 0
        assert ev_res["fn"] == 0
        assert ev_res["f1"] == 1.0

        # Parameter sweep (min_conf x consecutive_frames)
        sw = client.post(
            f"/api/runs/{run1}/sweep",
            json={
                "rule_id": "builtin.threshold_filter",
                "param_grid": {"min_conf": [0.5, 0.95], "consecutive_frames": [2, 5]},
            },
        ).json()
        assert sw["combo_count"] == 4
        assert sw["speedup_vs_yolo"] > 0
        assert sw["best"]["f1"] == 1.0

        # A6 Benchmark strides
        bm = client.get(f"/api/runs/{run1}/benchmark").json()
        assert len(bm["rows"]) == 4
        assert bm["rows"][0]["frame_stride"] == 1

        # Create second run for B2 compare & test burned MP4 export (B4)
        client.patch(
            f"/api/projects/{proj['id']}",
            json={
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.95, "min_count": 1, "consecutive_frames": 3},
                    }
                ]
            },
        )
        run2 = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            if client.get(f"/api/runs/{run2}").json()["run"]["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)

        cmp_res = client.post("/api/runs/compare", json={"run_id_a": run1, "run_id_b": run2}).json()
        assert cmp_res["video_diffs"][0]["alerts_a"] == 1
        assert cmp_res["video_diffs"][0]["alerts_b"] == 0

        mp4_res = client.get(f"/api/videos/{vid['id']}/export-annotated")
        assert mp4_res.status_code == 200
        assert len(mp4_res.content) > 100

        assert client.delete(f"/api/ground-truth/{gt_id}").status_code == 200


def test_real_yolo_smoke_when_weights_present(isolated_env):
    """WBS-A7: Smoke test real Ultralytics YOLO weights on an offline image if local .pt exists."""
    from app.config import BACKEND_DIR
    from app.engine.inference import YoloInferenceEngine

    weight = BACKEND_DIR / "yolo11n.pt"
    if not weight.exists():
        pytest.skip("yolo11n.pt not present locally; skipping real YOLO smoke test in CI")

    engine = YoloInferenceEngine()
    frame = np.full((360, 640, 3), 220, dtype=np.uint8)
    dets = engine.infer_frame(str(weight), frame, conf=0.25, tracker="none", imgsz=320, session_key="smoke")
    assert isinstance(dets, list)
    engine.release_session("smoke")


def test_line_crossing_both_and_reload_preserves_live_params(isolated_env):
    """Verify dual-direction entry/exit counting and that reload_rules preserves live-tuned params & state."""
    from app.database import create_project, create_run, get_project
    from app.engine.runner import RunSession

    rois = [{"id": "line_1", "name": "line_1", "type": "line", "points": [[0.5, 0.0], [0.5, 1.0]]}]
    line_rule = LineCrossingRule(params={"line_name": "line_1", "target_classes": "person", "direction": "both"})
    state = {}

    # Track 1 crosses A->B (entering), Track 2 crosses B->A (leaving)
    d1_a = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(60, 80, 120, 160), track_id=1)
    d1_b = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(200, 80, 260, 160), track_id=1)
    d2_b = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(210, 80, 270, 160), track_id=2)
    d2_a = Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(70, 80, 130, 160), track_id=2)

    line_rule.on_frame(FrameContext(0, 0.0, 10.0, 320, 240, [d1_a, d2_b], rois, state))
    res = line_rule.on_frame(FrameContext(1, 0.1, 10.0, 320, 240, [d1_b, d2_a], rois, state))
    assert res.triggered is True
    assert res.metrics["entering"] == 1
    assert res.metrics["leaving"] == 1
    assert res.metrics["net_count"] == 0
    assert "進入 1 · 離開 1" in res.message

    # Verify RunSession.update_rule_params persists and reload_rules preserves live dwell_seconds + rule_states
    proj = create_project(
        {
            "name": "Live Reload Persist Test",
            "model_path": "yolo11n.pt",
            "source_type": "video",
            "source_uri": str(isolated_env / "dummy.mp4"),
            "rois": [],
            "rules": [
                {
                    "rule_id": "builtin.roi_zone",
                    "enabled": True,
                    "params": {"roi_name": "zone_a", "target_classes": "person", "dwell_seconds": 1.0},
                }
            ],
        }
    )
    run = create_run(proj["id"], mode="batch")
    session = RunSession(run, proj)
    session.rule_states["builtin.roi_zone"] = {"enter_ts": {"1": 1.5}}

    session.update_rule_params("builtin.roi_zone", {"dwell_seconds": 4.5})
    time.sleep(0.15)  # allow background DB sync thread to finish
    session.reload_rules()

    reloaded_rule = dict(session.rule_instances)["builtin.roi_zone"]
    assert float(reloaded_rule.params["dwell_seconds"]) == 4.5
    assert session.rule_states["builtin.roi_zone"] == {"enter_ts": {"1": 1.5}}
    persisted = get_project(proj["id"])
    assert persisted is not None
    assert float(persisted["rules"][0]["params"]["dwell_seconds"]) == 4.5


def test_dynamic_sweep_grid_and_project_preprocess_ops(isolated_env, monkeypatch):
    """Verify dynamic PR sweep grid scales to high dwell/conf and projects run preprocess_ops on video frames."""
    from app.engine.evaluation import _default_sweep_grid

    grid = _default_sweep_grid(
        "builtin.roi_zone",
        {"dwell_seconds": 20.0},
        base_conf_threshold=0.6,
    )
    assert min(grid["min_conf"]) >= 0.6
    assert max(grid["min_conf"]) >= 0.85
    assert max(grid["dwell_seconds"]) >= 20.0
    assert min(grid["dwell_seconds"]) <= 5.0

    vid_dir = isolated_env / "videos"
    vid_dir.mkdir(parents=True, exist_ok=True)
    clip = vid_dir / "bright_test.mp4"
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(clip), fourcc, 10.0, (160, 120))
    for _ in range(6):
        # Asymmetric BGR frame so grayscale / brightness_contrast measurably changes pixels
        frame = np.full((120, 160, 3), (20, 40, 180), dtype=np.uint8)
        writer.write(frame)
    writer.release()

    captured_means = []

    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key="default"):
        captured_means.append(frame.mean(axis=(0, 1)).tolist())
        return [Detection(cls_id=0, cls_name="person", conf=0.85, bbox=(30, 20, 90, 100), track_id=1)]

    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    ops = [{"uid": "op1", "op": "grayscale", "label": "灰階", "enabled": True, "params": {}}]
    with TestClient(app) as client:
        proj_res = client.post(
            "/api/projects",
            json={
                "name": "Preprocess Video Project",
                "model_path": "yolo11n.pt",
                "source_type": "video",
                "source_uri": str(clip),
                "rois": [],
                "rules": [],
                "preprocess_ops": ops,
                "conf_threshold": 0.6,
            },
        )
        assert proj_res.status_code == 200
        proj = proj_res.json()["project"]
        assert len(proj["preprocess_ops"]) == 1

        dup_res = client.post(f"/api/projects/{proj['id']}/duplicate")
        assert dup_res.status_code == 200
        assert len(dup_res.json()["project"]["preprocess_ops"]) == 1

        pre = client.post(
            "/api/projects/utils/preflight",
            json={
                "model_path": "yolo11n.pt",
                "source_type": "video",
                "source_uri": str(clip),
                "rois": [],
                "rules": [],
                "preprocess_ops": ops,
                "load_model": False,
            },
        ).json()
        assert pre["source_meta"]["preview_jpeg_b64"]
        assert pre["source_meta"]["raw_preview_jpeg_b64"]
        assert pre["source_meta"]["preview_jpeg_b64"] != pre["source_meta"]["raw_preview_jpeg_b64"]

        run_id = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            if client.get(f"/api/runs/{run_id}").json()["run"]["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)

        assert len(captured_means) == 6
        # Grayscale makes all 3 channels identical (~equal values across B, G, R)
        b_ch, g_ch, r_ch = captured_means[0]
        assert abs(b_ch - r_ch) < 2.0 and abs(g_ch - r_ch) < 2.0


def test_multi_rule_gt_and_sweep_isolation(isolated_env, monkeypatch):
    """Ensure ROI & Line Crossing GTs coexist independently and sweep evaluates only the target rule."""
    vid_dir = isolated_env / "multi_rule"
    vid_dir.mkdir(parents=True, exist_ok=True)
    clip = _make_sample_video(vid_dir / "multi.mp4", num_frames=30, fps=10.0)

    # Track 1 crosses line at t=0.1s and stays in zone_a only 1.0s (t=1.0s..2.0s)
    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key="default"):
        idx = getattr(fake_infer, "_idx", 0)
        fake_infer._idx = (idx + 1) % 30
        if idx == 0:
            return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40, 80, 100, 160), track_id=1)]
        if idx == 1:
            # Crosses vertical line at x=0.5 (160px)
            return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(190, 80, 250, 160), track_id=1)]
        if 10 <= idx <= 20:
            # Stays inside zone_a [0.55..0.95, 0.2..0.8] -> (176..304, 48..192) for 1.0s
            return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(200, 80, 260, 160), track_id=1)]
        return []

    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    rois = [
        {"id": "zone_a", "name": "zone_a", "type": "polygon", "points": [[0.55, 0.2], [0.95, 0.2], [0.95, 0.8], [0.55, 0.8]]},
        {"id": "line_1", "name": "line_1", "type": "line", "points": [[0.5, 0.0], [0.5, 1.0]]},
    ]
    rules = [
        {"rule_id": "builtin.roi_zone", "enabled": True, "params": {"roi_name": "zone_a", "target_classes": "person", "min_conf": 0.4, "dwell_seconds": 0.5}},
        {"rule_id": "builtin.line_crossing", "enabled": True, "params": {"line_name": "line_1", "target_classes": "person", "min_conf": 0.4, "direction": "A_to_B"}},
    ]

    with TestClient(app) as client:
        proj_id = client.post(
            "/api/projects",
            json={
                "name": "Multi Rule GT Isolation",
                "model_path": "yolo11n.pt",
                "source_type": "video",
                "source_uri": str(clip),
                "rois": rois,
                "rules": rules,
            },
        ).json()["project"]["id"]
        run_id = client.post("/api/runs/start", json={"project_id": proj_id}).json()["run"]["id"]
        for _ in range(50):
            if client.get(f"/api/runs/{run_id}").json()["run"]["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)

        vid_id = client.get(f"/api/runs/{run_id}/videos").json()["videos"][0]["id"]
        # Add both a Line Crossing GT (0.0..0.3s) and an ROI GT (1.5..2.0s)
        gt_line = client.post(
            f"/api/videos/{vid_id}/ground-truth",
            json={"label": "alert", "start_sec": 0.0, "end_sec": 0.3},
        ).json()["ground_truth"]
        patch_res = client.patch(
            f"/api/ground-truth/{gt_line['id']}",
            json={"label": "builtin.line_crossing"},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["ground_truth"]["label"] == "builtin.line_crossing"

        client.post(
            f"/api/videos/{vid_id}/ground-truth",
            json={"label": "builtin.roi_zone", "start_sec": 1.5, "end_sec": 2.0},
        )

        ev_all = client.post(f"/api/runs/{run_id}/evaluate").json()
        assert ev_all["tp"] == 2
        assert ev_all["fp"] == 0
        assert ev_all["fn"] == 0
        assert ev_all["per_rule"]["builtin.roi_zone"]["tp"] == 1
        assert ev_all["per_rule"]["builtin.line_crossing"]["tp"] == 1

        # Sweep ROI across dwell [0.5, 3.0]: at dwell=3.0, ROI triggers 0 alerts -> Recall MUST drop to 0.0!
        # Previously line_crossing fired alongside and kept Recall=1.0!
        sw = client.post(
            f"/api/runs/{run_id}/sweep",
            json={
                "rule_id": "builtin.roi_zone",
                "param_grid": {"min_conf": [0.4], "dwell_seconds": [0.5, 3.0]},
            },
        ).json()
        assert sw["gt_count"] == 1
        by_dwell = {pt["params"]["dwell_seconds"]: pt for pt in sw["results"]}
        assert by_dwell[0.5]["recall"] == 1.0
        assert by_dwell[0.5]["total_alerts"] == 1
        assert by_dwell[3.0]["recall"] == 0.0
        assert by_dwell[3.0]["total_alerts"] == 0

        # Sweep all rules simultaneously (WBS academic evaluation: both ROI + Line Crossing PR curves & AP)
        sw_all = client.post(
            f"/api/runs/{run_id}/sweep-all",
            json={"iou_threshold": 0.5, "tolerance_sec": 0.0},
        ).json()
        assert len(sw_all["sweeps"]) == 2
        assert sw_all["macro_ap"] == 1.0


def test_academic_strict_tiou_and_spotting_matching():
    """Verify strict tIoU rejects grazing tails and Action Spotting enforces exact window containment."""
    from app.engine.evaluation import _compute_average_precision, match_intervals

    # 1. Interval grazing tail: pred [43.1, 43.9] vs GT [38.49, 43.97] -> raw tIoU = 0.8 / 5.48 = 0.146
    roi_preds = [{"id": "p1", "rule_id": "builtin.roi_zone", "start_sec": 43.1, "end_sec": 43.9}]
    roi_gts = [{"id": "g1", "label": "builtin.roi_zone", "start_sec": 38.49, "end_sec": 43.97}]

    strict = match_intervals(roi_preds, roi_gts, iou_threshold=0.5, tolerance_sec=0.0, rule_id_hint="builtin.roi_zone")
    assert strict["tp"] == 0 and strict["fp"] == 1 and strict["fn"] == 1
    assert strict["precision"] == 0.0

    # Zero-touching edge should NEVER match when tolerance_sec=0.0
    touch_preds = [{"id": "p2", "rule_id": "builtin.roi_zone", "start_sec": 37.5, "end_sec": 38.49}]
    assert match_intervals(touch_preds, roi_gts, iou_threshold=0.05, tolerance_sec=0.0)["tp"] == 0

    # 2. Point spotting (line_crossing): instant 19.3s inside [18.75, 21.04] -> TP; 17.5s outside -> FP/FN
    line_gts = [{"id": "lg1", "label": "builtin.line_crossing", "start_sec": 18.75, "end_sec": 21.04}]
    hit_spot = match_intervals(
        [{"id": "lp1", "rule_id": "builtin.line_crossing", "start_sec": 19.3, "end_sec": 19.3}],
        line_gts,
        iou_threshold=0.5,
        tolerance_sec=0.0,
        rule_id_hint="builtin.line_crossing",
    )
    assert hit_spot["tp"] == 1 and hit_spot["matches"][0]["method"] == "spotting"

    miss_spot = match_intervals(
        [{"id": "lp2", "rule_id": "builtin.line_crossing", "start_sec": 18.0, "end_sec": 18.0}],
        line_gts,
        iou_threshold=0.5,
        tolerance_sec=0.0,
        rule_id_hint="builtin.line_crossing",
    )
    assert miss_spot["tp"] == 0 and miss_spot["fp"] == 1

    # 3. VOC/COCO monotonic AP calculation sanity check
    ap = _compute_average_precision([
        {"recall": 0.33, "precision": 1.0},
        {"recall": 0.67, "precision": 1.0},
        {"recall": 1.0, "precision": 0.5},
    ])
    assert 0.8 <= ap <= 0.85


def test_audit_fixes_validation_cleanup_browse_404_h264_and_ast(isolated_env, monkeypatch):
    """Verify blank project rejection, browse allowlist, 404 on unknown run, H.264 MP4, AST guards & project file cleanup."""
    import os
    from app.rules.base import Detection

    vid_dir = isolated_env / "cleanup_vids"
    vid_dir.mkdir(parents=True, exist_ok=True)
    _make_sample_video(vid_dir / "sample.mp4", num_frames=12, fps=10.0)

    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40.0, 40.0, 120.0, 160.0), track_id=1)]

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    with TestClient(app) as client:
        # 1. Reject blank project names / model / uri
        blank_res = client.post(
            "/api/projects",
            json={
                "name": "   ",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(vid_dir),
            },
        )
        assert blank_res.status_code == 422

        # 2. Unknown run IDs return 404 instead of 200 empty arrays
        assert client.get("/api/runs/missing-run-id/videos").status_code == 404
        assert client.get("/api/runs/missing-run-id").status_code == 404
        assert client.get("/api/runs/missing-run-id/export-gt").status_code == 404

        # 3. Restrict filesystem browse away from OS system folders
        restricted_target = "C:\\Windows" if os.name == "nt" else "/etc"
        browse_denied = client.get("/api/projects/utils/browse", params={"path": restricted_target})
        assert browse_denied.status_code == 403

        # 4. Tightened AST guard rejects import os, getattr, and dunder access
        for bad_code in (
            "import os\nx = os.getcwd()\n",
            "x = getattr({}, '__class__')\n",
            "x = ().__class__.__bases__\n",
        ):
            res = client.put("/api/rules/file", json={"filename": "unsafe_test.py", "content": bad_code})
            assert res.status_code == 400

        # 5. Create project -> run with frame_stride=3 -> verify benchmark & H.264 MP4 -> delete cleans ALL files
        proj = client.post(
            "/api/projects",
            json={
                "name": "Cleanup & Stride Test",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(vid_dir),
                "frame_stride": 3,
                "rules": [
                    {
                        "rule_id": "builtin.threshold_filter",
                        "enabled": True,
                        "params": {"target_classes": "person", "min_conf": 0.5, "min_count": 1, "consecutive_frames": 2},
                    }
                ],
            },
        ).json()["project"]
        assert client.patch(f"/api/projects/{proj['id']}", json={"name": "  "}).status_code == 400

        run_id = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            r = client.get(f"/api/runs/{run_id}").json()["run"]
            if r["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        assert r["status"] == "completed"
        assert r["summary"]["frame_stride"] == 3
        assert r["summary"]["infer_calls"] == 4

        # Benchmark must not fabricate 1x from 3x cache
        bm = client.get(f"/api/runs/{run_id}/benchmark").json()
        assert bm["source_stride"] == 3
        row_1x = next(row for row in bm["rows"] if row["frame_stride"] == 1)
        assert row_1x["data_mode"] == "invalid_upsample"
        assert row_1x["recall"] is None

        vid = client.get(f"/api/runs/{run_id}/videos").json()["videos"][0]
        cache_p = Path(vid["cache_path"])
        thumb_p = Path(vid["thumbnail_path"])
        assert cache_p.exists() and thumb_p.exists()

        # Portable GT export/import across runs
        client.post(
            f"/api/videos/{vid['id']}/ground-truth",
            json={"label": "builtin.threshold_filter", "start_sec": 0.1, "end_sec": 0.8},
        )
        exported_gt = client.get(f"/api/runs/{run_id}/export-gt").json()
        assert exported_gt["count"] == 1

        # Recompute creates new immutable run and clones GTs cleanly
        recomp = client.post(
            f"/api/runs/{run_id}/recompute",
            json={"rule_id": "builtin.threshold_filter", "params": {"consecutive_frames": 2}},
        ).json()
        recomp_run_id = recomp["run"]["id"]
        assert recomp_run_id != run_id
        assert client.get(f"/api/runs/{recomp_run_id}/export-gt").json()["count"] == 1

        # Export annotated MP4 -> H.264 avc1 when FFmpeg binary is available
        exp_res = client.get(f"/api/videos/{vid['id']}/export-annotated")
        assert exp_res.status_code == 200
        assert b"avc1" in exp_res.content

        # Delete project -> cache, thumbnail, and exported MP4 files must be deleted
        del_res = client.delete(f"/api/projects/{proj['id']}").json()
        assert del_res["deleted"] is True
        assert del_res["deleted_files"] >= 3
        assert not cache_p.exists()
        assert not thumb_p.exists()
        assert not list(app_config.EXPORTS_DIR.glob(f"annotated_{vid['id'][:8]}*.mp4"))


def test_dataset_annotation_studio_e2e(isolated_env, monkeypatch):
    import io
    import zipfile

    video_dir = isolated_env / "ds_videos"
    video_dir.mkdir()
    _make_sample_video(video_dir / "ds_clip.mp4", num_frames=10, fps=10.0)

    def fake_infer(model_path, frame, conf=0.25, tracker="bytetrack.yaml", imgsz=640, session_key=None):
        return [Detection(cls_id=0, cls_name="person", conf=0.9, bbox=(40.0, 20.0, 140.0, 200.0), track_id=1)]

    monkeypatch.setattr(inference_engine, "reset_tracker", lambda model_path, session_key=None: None)
    monkeypatch.setattr(inference_engine, "infer_frame", fake_infer)

    # Create sample JPEG bytes
    img_arr = np.zeros((240, 320, 3), dtype=np.uint8)
    ok_jpg, enc_jpg = cv2.imencode(".jpg", img_arr)
    assert ok_jpg
    jpg_bytes = enc_jpg.tobytes()

    with TestClient(app) as client:
        # 1. Validation & create dataset
        assert client.post("/api/datasets", json={"name": "   ", "classes": ["person"]}).status_code == 422
        ds_res = client.post(
            "/api/datasets",
            json={"name": "路口清潔標註集", "description": "test dataset", "classes": ["person", "waste", "bag"]},
        )
        assert ds_res.status_code == 200
        ds_id = ds_res.json()["dataset"]["id"]

        # 2. Upload images + reject invalid binary
        bad_up = client.post(
            f"/api/datasets/{ds_id}/upload-images",
            files=[("files", ("bad.jpg", b"not-an-image", "image/jpeg"))],
        )
        assert bad_up.status_code == 400

        up_res = client.post(
            f"/api/datasets/{ds_id}/upload-images",
            files=[
                ("files", ("sample_a.jpg", jpg_bytes, "image/jpeg")),
                ("files", ("sample_b.jpg", jpg_bytes, "image/jpeg")),
            ],
            data={"split": "train"},
        )
        assert up_res.status_code == 200
        assert up_res.json()["added"] == 2
        uploaded_items = up_res.json()["items"]

        # 3. Extract video frames from a completed run's video
        proj = client.post(
            "/api/projects",
            json={
                "name": "DS Source Proj",
                "model_path": "yolo11n.pt",
                "source_type": "folder",
                "source_uri": str(video_dir),
                "rules": [{"rule_id": "builtin.threshold_filter", "enabled": True, "params": {}}],
            },
        ).json()["project"]
        run_id = client.post("/api/runs/start", json={"project_id": proj["id"]}).json()["run"]["id"]
        for _ in range(50):
            if client.get(f"/api/runs/{run_id}").json()["run"]["status"] in ("completed", "failed"):
                break
            time.sleep(0.05)
        vid_id = client.get(f"/api/runs/{run_id}/videos").json()["videos"][0]["id"]

        imp_res = client.post(
            f"/api/datasets/{ds_id}/import-video-frames",
            json={"video_id": vid_id, "interval_sec": 0.3, "max_frames": 3, "only_alerts": False},
        )
        assert imp_res.status_code == 200
        assert imp_res.json()["added"] == 3
        frame_items = imp_res.json()["items"]
        assert frame_items[0]["source_info"].startswith("video:")

        # 4. Save manual BBox annotations + resize update
        first_id = uploaded_items[0]["id"]
        put_res = client.put(
            f"/api/dataset-items/{first_id}/annotations",
            json={
                "split": "train",
                "annotations": [
                    {"id": "box_1", "class_id": 1, "x_center": 0.5, "y_center": 0.6, "width": 0.25, "height": 0.3, "source": "manual"},
                    {"id": "box_2", "class_id": 2, "x_center": 0.2, "y_center": 0.3, "width": 0.15, "height": 0.2, "source": "manual"},
                ],
            },
        )
        assert put_res.status_code == 200
        assert put_res.json()["item"]["box_count"] == 2
        assert client.get(f"/api/dataset-items/{first_id}/image").status_code == 200

        # Annotate another frame cleanly as class 0 ("person") and test resize update
        frame0_id = frame_items[0]["id"]
        resize_res = client.put(
            f"/api/dataset-items/{frame0_id}/annotations",
            json={
                "split": "test",
                "annotations": [
                    {"id": "box_f0", "class_id": 0, "x_center": 0.45, "y_center": 0.5, "width": 0.4, "height": 0.5, "source": "manual"}
                ],
            },
        )
        assert resize_res.status_code == 200
        assert resize_res.json()["item"]["split"] == "test"

        # 5. Custom train/val/test split ratios (60 / 20 / 20 on 5 items -> 3 / 1 / 1)
        bad_split = client.post(
            f"/api/datasets/{ds_id}/auto-split",
            json={"train_ratio": 0, "val_ratio": 0, "test_ratio": 0},
        )
        assert bad_split.status_code == 422

        split_res = client.post(
            f"/api/datasets/{ds_id}/auto-split",
            json={"train_ratio": 60, "val_ratio": 20, "test_ratio": 20},
        )
        assert split_res.status_code == 200
        split_data = split_res.json()
        assert split_data["train_count"] == 3
        assert split_data["val_count"] == 1
        assert split_data["test_count"] == 1

        # Delete class index 1 ("waste"), remap 0->0, 2->1
        patch_res = client.patch(
            f"/api/datasets/{ds_id}",
            json={"classes": ["person", "bag"], "class_remap": {"0": 0, "2": 1}},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["dataset"]["classes"] == ["person", "bag"]

        # 6. Export standard YOLO ZIP including train/val/test and inspect contents
        zip_res = client.get(f"/api/datasets/{ds_id}/export-yolo")
        assert zip_res.status_code == 200
        zf = zipfile.ZipFile(io.BytesIO(zip_res.content))
        names = set(zf.namelist())
        assert "data.yaml" in names
        assert "classes.txt" in names
        data_yaml = zf.read("data.yaml").decode("utf-8")
        assert "train: images/train" in data_yaml
        assert "val: images/val" in data_yaml
        assert "test: images/test" in data_yaml
        assert "nc: 2" in data_yaml
        assert '"bag"' in data_yaml
        label_files = [n for n in names if n.startswith("labels/") and n.endswith(".txt")]
        assert len(label_files) == 5
        assert any(n.startswith("labels/test/") for n in label_files)
        non_empty_labels = [zf.read(lf).decode("utf-8").strip() for lf in label_files if zf.read(lf).strip()]
        assert len(non_empty_labels) == 2
        first_line_parts = non_empty_labels[0].splitlines()[0].split()
        assert len(first_line_parts) == 5
        assert int(first_line_parts[0]) in (0, 1)

        # 7. Delete single item and full dataset disk cleanup
        second_id = uploaded_items[1]["id"]
        second_img = Path(uploaded_items[1]["image_path"])
        assert second_img.exists()
        assert client.delete(f"/api/dataset-items/{second_id}").status_code == 200
        assert not second_img.exists()

        ds_dir = app_config.DATASETS_DIR / ds_id
        assert ds_dir.exists()
        assert client.delete(f"/api/datasets/{ds_id}").status_code == 200
        assert not ds_dir.exists()
        assert client.get(f"/api/datasets/{ds_id}").status_code == 404
        client.delete(f"/api/projects/{proj['id']}")

