"""Real multi-stride YOLO inference benchmark (1x / 2x / 3x / 5x) on representative New Taipei CCTV clips.

Measures BOTH pure YOLO inference latency (excluding frame decode & pauses) and full-loop throughput
without upsampling sparse caches or faking 1x from 3x runs. Outputs eval/stride_benchmark.csv & json.
"""
import csv
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

import cv2

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.engine.cache import EventAccumulator, evaluate_rules_on_frame
from app.engine.inference import YoloInferenceEngine, get_compute_device_info
from app.rules.base import Detection
from app.rules.loader import RuleRegistry

CLIP_DIR = Path(r"D:\MiTAC\神通新北攝影機影片20261022\1\littering\sliced_clips\littering")
SAMPLE_CLIPS = [
    # Positive daytime 2 pedestrians (310f), Positive 2 backpackers (310f), Negative passing SUV (309f) -> 929 frames
    "三重區_三重區中正南路199號旁_20261022173000_20261022173959_presence_500_534_littering_0.0to10.0.mp4",
    "三重區_三重區中正南路199號旁_20261022193000_20261022193959_presence_218_252_littering_1.0to11.0.mp4",
    "三重區_三重區中正南路199號旁_20261022151000_20261022151959_presence_524_573_littering_14.5to24.5.mp4",
]

ROIS = [
    {
        "id": "zone_a",
        "name": "zone_a",
        "type": "polygon",
        "points": [[0.1662, 0.138], [0.1595, 0.6782], [0.5814, 0.6737], [0.5613, 0.1335]],
        "color": "#a855f7",
    }
]
RULES_CFG = [
    {
        "rule_id": "builtin.roi_zone",
        "enabled": True,
        "params": {
            "roi_name": "zone_a",
            "target_classes": "person",
            "min_conf": 0.35,
            "dwell_seconds": 1.5,
            "anchor": "center",
        },
    }
]


def run_benchmark_for_model(model_path: str, model_label: str, imgsz: int = 480) -> List[Dict[str, Any]]:
    engine = YoloInferenceEngine()
    registry = RuleRegistry()
    clip_paths = [CLIP_DIR / name for name in SAMPLE_CLIPS]
    for cp in clip_paths:
        if not cp.exists():
            raise FileNotFoundError(f"Missing clip: {cp}")

    # Pre-decode sample frame for warmup
    cap0 = cv2.VideoCapture(str(clip_paths[0]))
    ok0, fr0 = cap0.read()
    cap0.release()
    if ok0 and fr0 is not None:
        engine.infer_frame(model_path, fr0, conf=0.25, tracker="none", imgsz=imgsz, session_key="warmup")
        engine.release_session("warmup")

    rows: List[Dict[str, Any]] = []
    cached_1x_frames: List[tuple] = []
    baseline_alerts = 0

    for stride in (1, 2, 3, 5):
        sess_key = f"bench_{model_label}_s{stride}"
        total_frames = 0
        yolo_calls = 0
        yolo_infer_sec = 0.0
        total_alerts = 0
        t_wall_start = time.perf_counter()

        for clip_idx, cp in enumerate(clip_paths):
            engine.reset_tracker(model_path, session_key=sess_key)
            cap = cv2.VideoCapture(str(cp))
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 31.0)
            if fps <= 0.1 or fps > 120.0:
                fps = 31.0
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 2048)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 1536)

            rule_instances = registry.build_rule_instances(RULES_CFG)
            for _, r in rule_instances:
                r.on_start({"filename": cp.name, "fps": fps, "width": w, "height": h})
            rule_states: Dict[str, Dict[str, Any]] = {}
            acc = EventAccumulator()
            last_dets: List[Detection] = []
            clip_cache: List[tuple] = []

            f_idx = 0
            while True:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                timestamp = f_idx / fps
                if f_idx % stride == 0:
                    ti0 = time.perf_counter()
                    dets = engine.infer_frame(
                        model_path=model_path,
                        frame=frame,
                        conf=0.25,
                        tracker="bytetrack.yaml",
                        imgsz=imgsz,
                        session_key=sess_key,
                    )
                    yolo_infer_sec += time.perf_counter() - ti0
                    yolo_calls += 1
                    last_dets = dets
                else:
                    dets = list(last_dets)

                if stride == 1:
                    clip_cache.append((f_idx, timestamp, dets))

                rr_list, _, _ = evaluate_rules_on_frame(
                    rule_instances=rule_instances,
                    rule_states=rule_states,
                    frame_idx=f_idx,
                    timestamp=timestamp,
                    fps=fps,
                    width=w,
                    height=h,
                    detections=dets,
                    rois=ROIS,
                )
                acc.update(f_idx, timestamp, rr_list)
                f_idx += 1
                total_frames += 1

            cap.release()
            preds = acc.flush()
            total_alerts += len(preds)
            if stride == 1:
                cached_1x_frames.append((cp.name, fps, w, h, clip_cache))

        wall_sec = time.perf_counter() - t_wall_start
        engine.release_session(sess_key)

        # Measure pure rule-only cache recompute time on exact same stride pattern
        tr0 = time.perf_counter()
        if cached_1x_frames:
            for cname, fps, w, h, frames_list in cached_1x_frames:
                r_inst = registry.build_rule_instances(RULES_CFG)
                for _, r in r_inst:
                    r.on_start({"filename": cname, "fps": fps, "width": w, "height": h})
                r_states: Dict[str, Dict[str, Any]] = {}
                r_acc = EventAccumulator()
                ld: List[Detection] = []
                for fi, ts, ds in frames_list:
                    if fi % stride == 0:
                        ld = ds
                    rr_list, _, _ = evaluate_rules_on_frame(
                        rule_instances=r_inst,
                        rule_states=r_states,
                        frame_idx=fi,
                        timestamp=ts,
                        fps=fps,
                        width=w,
                        height=h,
                        detections=ld,
                        rois=ROIS,
                    )
                    r_acc.update(fi, ts, rr_list)
                r_acc.flush()
        recompute_ms = round((time.perf_counter() - tr0) * 1000.0, 2)

        if stride == 1:
            baseline_alerts = total_alerts

        pure_infer_fps = round(total_frames / max(1e-3, yolo_infer_sec), 2)
        e2e_fps = round(total_frames / max(1e-3, wall_sec), 2)
        retention = round(min(1.0, total_alerts / baseline_alerts), 4) if baseline_alerts > 0 else 1.0

        row = {
            "model": model_label,
            "imgsz": imgsz,
            "frame_stride": stride,
            "mode": "measured",
            "total_frames": total_frames,
            "yolo_calls": yolo_calls,
            "pure_yolo_sec": round(yolo_infer_sec, 2),
            "e2e_wall_sec": round(wall_sec, 2),
            "pure_yolo_effective_fps": pure_infer_fps,
            "e2e_effective_fps": e2e_fps,
            "cache_recompute_ms": recompute_ms,
            "total_alerts": total_alerts,
            "alert_retention_vs_1x": retention,
        }
        print(json.dumps(row, ensure_ascii=False), flush=True)
        rows.append(row)

    return rows


def main() -> None:
    out_dir = ROOT_DIR / "eval"
    out_dir.mkdir(parents=True, exist_ok=True)
    dev = get_compute_device_info()
    print("Device:", dev, flush=True)

    all_rows: List[Dict[str, Any]] = []
    # Run lightweight yolo11n first, then yolo11m (same real 3 clips, real strides 1x/2x/3x/5x)
    nano_w = str(BACKEND_DIR / "yolo11n.pt")
    if Path(nano_w).exists():
        all_rows.extend(run_benchmark_for_model(nano_w, "yolo11n.pt", imgsz=480))
    med_w = r"C:\Users\a0905\yolo11m.pt"
    if Path(med_w).exists():
        all_rows.extend(run_benchmark_for_model(med_w, "yolo11m.pt", imgsz=480))

    csv_path = out_dir / "stride_benchmark.csv"
    if all_rows:
        fieldnames = list(all_rows[0].keys())
        with csv_path.open("w", newline="", encoding="utf-8-sig") as fh:
            w = csv.DictWriter(fh, fieldnames=fieldnames)
            w.writeheader()
            w.writerows(all_rows)
        (out_dir / "stride_benchmark.json").write_text(
            json.dumps({"device": dev, "clips": SAMPLE_CLIPS, "rows": all_rows}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        print("Saved:", csv_path, flush=True)


if __name__ == "__main__":
    main()
