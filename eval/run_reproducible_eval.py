"""Reproducible train/test quantitative evaluation script on the 28 New Taipei CCTV clips.

1. Reads eval/gt_newtaipei_28.json (chronological 18-clip Tune / 10-clip Held-out Test split).
2. Replays cached detections from YoloDashboard SQLite run dd63c324 (yolo11m.pt, imgsz=480, stride=3)
   without modifying the DB (unless --sync-db is explicitly passed to import the 28 GTs).
3. Tunes parameters on Tune Split (18 clips) ONLY, freezes optimal params, evaluates ONCE on
   Held-out Test Split (10 clips) for both builtin.roi_zone and builtin.littering.
4. Outputs reproducible eval/eval_results.json and eval/eval_summary.csv cleanly for Git tracking.
"""
import argparse
import csv
import itertools
import json
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.engine.cache import EventAccumulator, evaluate_rules_on_frame, read_cache_frames  # noqa: E402
from app.engine.evaluation import _compute_average_precision, _compute_prf, match_intervals  # noqa: E402
from app.rules.base import Detection  # noqa: E402
from app.rules.loader import RuleRegistry  # noqa: E402

RUN_ID_28 = "dd63c324-262a-4538-9bf6-4bbf7a964a76"


def load_cached_clips(gt_manifest: Dict[str, Any], db_path: Path) -> List[Dict[str, Any]]:
    c = sqlite3.connect(str(db_path))
    c.row_factory = sqlite3.Row
    rows = {r["filename"]: dict(r) for r in c.execute("SELECT * FROM videos WHERE run_id = ?", (RUN_ID_28,)).fetchall()}
    c.close()

    clips: List[Dict[str, Any]] = []
    for item in gt_manifest["clips"]:
        fname = item["filename"]
        v = rows.get(fname)
        if not v or not v.get("cache_path") or not Path(v["cache_path"]).exists():
            raise FileNotFoundError(f"Missing cache for {fname}; ensure DB/cache from batch {RUN_ID_28} exists locally.")
        raw = read_cache_frames(v["cache_path"])
        frames = [
            (int(fr["frame_idx"]), float(fr["t"]), [Detection.from_dict(d) for d in fr.get("detections", [])])
            for fr in raw
        ]
        clips.append(
            {
                **item,
                "video": v,
                "frames": frames,
            }
        )
    return clips


def evaluate_rule_on_split(
    clips: List[Dict[str, Any]],
    rois: List[Dict[str, Any]],
    rule_cfg: Dict[str, Any],
    registry: RuleRegistry,
    iou_threshold: float = 0.5,
    tolerance_sec: float = 0.0,
) -> Dict[str, Any]:
    rule_id = rule_cfg["rule_id"]
    tp = fp = fn = total_alerts = total_gts = 0
    per_clip: List[Dict[str, Any]] = []

    t0 = time.perf_counter()
    for cl in clips:
        v = cl["video"]
        r_inst = registry.build_rule_instances([rule_cfg])
        for _, r in r_inst:
            r.on_start(v)
        rule_states: Dict[str, Dict[str, Any]] = {}
        acc = EventAccumulator()
        fps = float(v.get("fps") or cl["fps"] or 31.0)
        w = int(v.get("width") or 2048)
        h = int(v.get("height") or 1536)

        for fi, ts, dets in cl["frames"]:
            rr_list, _, _ = evaluate_rules_on_frame(
                rule_instances=r_inst,
                rule_states=rule_states,
                frame_idx=fi,
                timestamp=ts,
                fps=fps,
                width=w,
                height=h,
                detections=dets,
                rois=rois,
            )
            acc.update(fi, ts, rr_list)
        preds = acc.flush()
        gts = [g for g in cl["gts"] if g.get("label") == rule_id]
        m = match_intervals(preds, gts, iou_threshold=iou_threshold, tolerance_sec=tolerance_sec, rule_id_hint=rule_id)
        tp += m["tp"]
        fp += m["fp"]
        fn += m["fn"]
        total_alerts += len(preds)
        total_gts += len(gts)
        per_clip.append(
            {
                "idx": cl["idx"],
                "split": cl["split"],
                "filename": cl["filename"],
                "pred_count": len(preds),
                "gt_count": len(gts),
                "tp": m["tp"],
                "fp": m["fp"],
                "fn": m["fn"],
                "preds": [(p["start_sec"], p["end_sec"]) for p in preds],
                "gts": [(g["start_sec"], g["end_sec"]) for g in gts],
            }
        )

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    precision, recall, f1 = _compute_prf(tp, fp, fn, total_gts)
    return {
        "rule_id": rule_id,
        "params": rule_cfg["params"],
        "clip_count": len(clips),
        "gt_count": total_gts,
        "pred_count": total_alerts,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "elapsed_ms": elapsed_ms,
        "per_clip": per_clip,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--iou", type=float, default=0.5)
    parser.add_argument("--tol", type=float, default=0.0)
    args = parser.parse_args()

    gt_path = ROOT_DIR / "eval" / "gt_newtaipei_28.json"
    gt_manifest = json.loads(gt_path.read_text(encoding="utf-8"))
    db_path = ROOT_DIR / "data" / "yolo_dashboard.db"

    clips = load_cached_clips(gt_manifest, db_path)
    rois = gt_manifest["rois"]
    tune_clips = [c for c in clips if c["split"] == "tune"]
    test_clips = [c for c in clips if c["split"] == "test"]
    registry = RuleRegistry()

    # 1. Tune builtin.roi_zone strictly on Tune Split (18 clips)
    roi_grid = {"min_conf": [0.25, 0.35, 0.45, 0.55, 0.65], "dwell_seconds": [0.5, 1.0, 1.5, 2.5, 4.0]}
    roi_combos = [
        {"min_conf": mc, "dwell_seconds": dw}
        for mc, dw in itertools.product(roi_grid["min_conf"], roi_grid["dwell_seconds"])
    ]

    t_sweep0 = time.perf_counter()
    tune_results: List[Dict[str, Any]] = []
    for combo in roi_combos:
        cfg = {
            "rule_id": "builtin.roi_zone",
            "enabled": True,
            "params": {"roi_name": "zone_a", "target_classes": "person", "anchor": "center", **combo},
        }
        ev = evaluate_rule_on_split(tune_clips, rois, cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)
        tune_results.append(
            {
                "params": combo,
                "tp": ev["tp"],
                "fp": ev["fp"],
                "fn": ev["fn"],
                "pred_count": ev["pred_count"],
                "precision": ev["precision"],
                "recall": ev["recall"],
                "f1": ev["f1"],
                "elapsed_ms": ev["elapsed_ms"],
            }
        )
    sweep_tune_ms = round((time.perf_counter() - t_sweep0) * 1000.0, 2)
    tune_grid_auc = _compute_average_precision(tune_results)
    best_roi_tune = max(tune_results, key=lambda x: (x["f1"], x["precision"], -x["fp"]))

    # Evaluate frozen best ROI params on Held-out Test Split (10 clips) and Full 28 clips
    frozen_roi_cfg = {
        "rule_id": "builtin.roi_zone",
        "enabled": True,
        "params": {"roi_name": "zone_a", "target_classes": "person", "anchor": "center", **best_roi_tune["params"]},
    }
    roi_test_eval = evaluate_rule_on_split(test_clips, rois, frozen_roi_cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)
    roi_test_relaxed = evaluate_rule_on_split(test_clips, rois, frozen_roi_cfg, registry, iou_threshold=0.3, tolerance_sec=0.0)
    roi_full_eval = evaluate_rule_on_split(clips, rois, frozen_roi_cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)

    # 2. Evaluate builtin.littering on full 28 clips (and splits) against COCO detections
    # Note: clips have NO mid-clip COCO littering drop events; evaluate alerts/FPs produced on COCO labels
    litter_cfg = {
        "rule_id": "builtin.littering",
        "enabled": True,
        "params": {
            "person_class": "person",
            "trash_classes": "bottle,cup,backpack,handbag,suitcase",
            "roi_name": "",
            "min_conf": 0.25,
            "assoc_distance_px": 140,
            "separation_px": 160,
            "stationary_px": 25,
            "abandon_seconds": 1.5,
        },
    }
    litter_tune = evaluate_rule_on_split(tune_clips, rois, litter_cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)
    litter_test = evaluate_rule_on_split(test_clips, rois, litter_cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)
    litter_full = evaluate_rule_on_split(clips, rois, litter_cfg, registry, iou_threshold=args.iou, tolerance_sec=args.tol)

    report = {
        "run_id_cached_detections": RUN_ID_28,
        "model": "yolo11m.pt (COCO-80 pretrained)",
        "capture_settings": {"imgsz": 480, "frame_stride": 3, "conf_threshold": 0.25},
        "eval_criteria": {"iou_threshold": args.iou, "tolerance_sec": args.tol},
        "tune_split": {
            "clip_count": len(tune_clips),
            "gt_roi_intervals": sum(len([g for g in c["gts"] if g["label"] == "builtin.roi_zone"]) for c in tune_clips),
            "roi_combo_count": len(tune_results),
            "roi_sweep_ms": sweep_tune_ms,
            "roi_avg_single_eval_ms": round(sweep_tune_ms / len(tune_results), 2),
            "roi_grid_pr_auc": tune_grid_auc,
            "best_params_from_tune": best_roi_tune,
            "all_tune_combos": tune_results,
        },
        "test_split_frozen": {
            "clip_count": len(test_clips),
            "roi_zone_tiou_0_5": {k: v for k, v in roi_test_eval.items() if k != "per_clip"},
            "roi_zone_tiou_0_3": {k: v for k, v in roi_test_relaxed.items() if k != "per_clip"},
            "roi_zone_per_clip": roi_test_eval["per_clip"],
        },
        "full_28_roi_zone": {k: v for k, v in roi_full_eval.items() if k != "per_clip"},
        "littering_coco_audit": {
            "note": "Evaluates built-in LitteringRule using COCO classes (bottle,cup,backpack,handbag,suitcase) on cached yolo11m detections; plastic trash bags outside COCO categories cannot be detected without domain fine-tuning.",
            "tune_alerts": litter_tune["pred_count"],
            "test_alerts": litter_test["pred_count"],
            "full_28_alerts": litter_full["pred_count"],
            "triggered_clips": [c for c in litter_full["per_clip"] if c["pred_count"] > 0],
        },
    }

    (ROOT_DIR / "eval" / "eval_results.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )

    csv_rows = [
        {
            "rule": "builtin.roi_zone",
            "split": "tune_18 (best_frozen)",
            "iou_threshold": args.iou,
            "clip_count": len(tune_clips),
            "gt_count": report["tune_split"]["gt_roi_intervals"],
            "pred_count": best_roi_tune["pred_count"],
            "tp": best_roi_tune["tp"],
            "fp": best_roi_tune["fp"],
            "fn": best_roi_tune["fn"],
            "precision": best_roi_tune["precision"],
            "recall": best_roi_tune["recall"],
            "f1": best_roi_tune["f1"],
            "params": json.dumps(best_roi_tune["params"]),
        },
        {
            "rule": "builtin.roi_zone",
            "split": "test_10 (frozen_from_tune)",
            "iou_threshold": args.iou,
            "clip_count": len(test_clips),
            "gt_count": roi_test_eval["gt_count"],
            "pred_count": roi_test_eval["pred_count"],
            "tp": roi_test_eval["tp"],
            "fp": roi_test_eval["fp"],
            "fn": roi_test_eval["fn"],
            "precision": roi_test_eval["precision"],
            "recall": roi_test_eval["recall"],
            "f1": roi_test_eval["f1"],
            "params": json.dumps(best_roi_tune["params"]),
        },
        {
            "rule": "builtin.roi_zone",
            "split": "test_10 (frozen_from_tune_relaxed)",
            "iou_threshold": 0.3,
            "clip_count": len(test_clips),
            "gt_count": roi_test_relaxed["gt_count"],
            "pred_count": roi_test_relaxed["pred_count"],
            "tp": roi_test_relaxed["tp"],
            "fp": roi_test_relaxed["fp"],
            "fn": roi_test_relaxed["fn"],
            "precision": roi_test_relaxed["precision"],
            "recall": roi_test_relaxed["recall"],
            "f1": roi_test_relaxed["f1"],
            "params": json.dumps(best_roi_tune["params"]),
        },
        {
            "rule": "builtin.roi_zone",
            "split": "all_28 (frozen)",
            "iou_threshold": args.iou,
            "clip_count": len(clips),
            "gt_count": roi_full_eval["gt_count"],
            "pred_count": roi_full_eval["pred_count"],
            "tp": roi_full_eval["tp"],
            "fp": roi_full_eval["fp"],
            "fn": roi_full_eval["fn"],
            "precision": roi_full_eval["precision"],
            "recall": roi_full_eval["recall"],
            "f1": roi_full_eval["f1"],
            "params": json.dumps(best_roi_tune["params"]),
        },
        {
            "rule": "builtin.littering (COCO-only)",
            "split": "all_28",
            "iou_threshold": args.iou,
            "clip_count": len(clips),
            "gt_count": 0,
            "pred_count": litter_full["pred_count"],
            "tp": litter_full["tp"],
            "fp": litter_full["fp"],
            "fn": litter_full["fn"],
            "precision": litter_full["precision"],
            "recall": litter_full["recall"],
            "f1": litter_full["f1"],
            "params": json.dumps({"trash_classes": litter_cfg["params"]["trash_classes"], "abandon_seconds": 1.5}),
        },
    ]

    with (ROOT_DIR / "eval" / "eval_summary.csv").open("w", newline="", encoding="utf-8-sig") as fh:
        w = csv.DictWriter(fh, fieldnames=list(csv_rows[0].keys()))
        w.writeheader()
        w.writerows(csv_rows)

    print(json.dumps({k: v for k, v in report.items() if k != "tune_split"} | {"tune_best": best_roi_tune, "tune_sweep_ms": sweep_tune_ms, "tune_grid_pr_auc": tune_grid_auc}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
