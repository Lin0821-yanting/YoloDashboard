import copy
from datetime import datetime
import itertools
import time
from typing import Any, Dict, List, Optional, Tuple

from app.database import (
    get_project,
    get_run,
    infer_rule_id,
    list_events,
    list_ground_truth,
    list_videos,
)
from app.engine.cache import EventAccumulator, evaluate_rules_on_frame, read_cache_frames
from app.rules.base import Detection
from app.rules.loader import RuleRegistry


def _is_point_event(item: Dict[str, Any], rule_id_hint: Optional[str] = None) -> bool:
    rid = (rule_id_hint or item.get("rule_id") or infer_rule_id(item.get("rule_name", ""))).strip()
    if rid == "builtin.line_crossing":
        return True
    p_s = float(item.get("start_sec", 0.0))
    p_e = float(item.get("end_sec", p_s))
    return (p_e - p_s) <= 0.15 and "越線" in str(item.get("rule_name", ""))


def _temporal_iou_with_tolerance(
    p_start: float,
    p_end: float,
    g_start: float,
    g_end: float,
    tolerance_sec: float = 0.0,
) -> float:
    """Compute strict temporal IoU (with optional symmetric boundary tolerance)."""
    tol = max(0.0, float(tolerance_sec))
    ps = max(0.0, float(p_start) - tol)
    pe = max(ps, float(p_end) + tol)
    gs = float(g_start)
    ge = max(gs, float(g_end))

    inter = max(0.0, min(pe, ge) - max(ps, gs))
    if inter <= 0.0:
        return 0.0
    union = max(1e-6, max(pe, ge) - min(ps, gs))
    return inter / union


def _match_score_pair(
    pred: Dict[str, Any],
    gt: Dict[str, Any],
    iou_threshold: float,
    tolerance_sec: float,
    rule_id_hint: Optional[str] = None,
) -> Optional[Tuple[float, float, str]]:
    """Return (rank_score, display_tiou, method) if pred matches gt under strict criteria, else None."""
    p_start = float(pred.get("start_sec", 0.0))
    p_end = max(p_start, float(pred.get("end_sec", p_start)))
    g_start = float(gt.get("start_sec", 0.0))
    g_end = max(g_start, float(gt.get("end_sec", g_start)))

    if _is_point_event(pred, rule_id_hint=rule_id_hint):
        # Academic Action Spotting: instant event timestamp must fall within [g_start - tol, g_end + tol]
        t_cross = 0.5 * (p_start + p_end)
        tol = max(0.0, float(tolerance_sec))
        if t_cross < (g_start - tol) or t_cross > (g_end + tol):
            return None
        gt_center = 0.5 * (g_start + g_end)
        half_span = max(0.25, 0.5 * (g_end - g_start) + tol)
        rank_score = max(0.05, 1.0 - abs(t_cross - gt_center) / (half_span + 1e-6))
        return rank_score, rank_score, "spotting"

    tiou = _temporal_iou_with_tolerance(
        p_start, p_end, g_start, g_end, tolerance_sec=tolerance_sec
    )
    if tiou >= iou_threshold and tiou > 0.0:
        return tiou, tiou, "tiou"
    return None


def match_intervals(
    preds: List[Dict[str, Any]],
    gts: List[Dict[str, Any]],
    iou_threshold: float = 0.5,
    tolerance_sec: float = 0.0,
    rule_id_hint: Optional[str] = None,
) -> Dict[str, Any]:
    """Greedy 1-to-1 matching between predicted event intervals and ground-truth intervals."""
    candidates: List[Tuple[float, float, str, int, int]] = []
    for pi, p in enumerate(preds):
        for gi, g in enumerate(gts):
            pair = _match_score_pair(
                p,
                g,
                iou_threshold=iou_threshold,
                tolerance_sec=tolerance_sec,
                rule_id_hint=rule_id_hint,
            )
            if pair is not None:
                rank_score, display_tiou, method = pair
                candidates.append((rank_score, display_tiou, method, pi, gi))

    candidates.sort(key=lambda x: x[0], reverse=True)
    matched_p = set()
    matched_g = set()
    matches: List[Dict[str, Any]] = []

    for _, display_tiou, method, pi, gi in candidates:
        if pi in matched_p or gi in matched_g:
            continue
        matched_p.add(pi)
        matched_g.add(gi)
        matches.append(
            {
                "pred_idx": pi,
                "gt_idx": gi,
                "pred_id": preds[pi].get("id"),
                "gt_id": gts[gi].get("id"),
                "tiou": round(display_tiou, 3),
                "method": method,
            }
        )

    tp = len(matches)
    fp = len(preds) - tp
    fn = len(gts) - tp
    precision = tp / (tp + fp) if (tp + fp) > 0 else (1.0 if len(gts) == 0 else 0.0)
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    tp_pred_ids = [preds[i].get("id") for i in matched_p if preds[i].get("id")]
    fp_pred_ids = [preds[i].get("id") for i in range(len(preds)) if i not in matched_p and preds[i].get("id")]
    tp_gt_ids = [gts[i].get("id") for i in matched_g if gts[i].get("id")]
    fn_gt_ids = [gts[i].get("id") for i in range(len(gts)) if i not in matched_g and gts[i].get("id")]

    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "matches": matches,
        "tp_pred_ids": tp_pred_ids,
        "fp_pred_ids": fp_pred_ids,
        "tp_gt_ids": tp_gt_ids,
        "fn_gt_ids": fn_gt_ids,
    }


def _event_rule_key(ev: Dict[str, Any]) -> str:
    return (ev.get("rule_id") or infer_rule_id(ev.get("rule_name", "")) or ev.get("rule_name") or "").strip()


def _select_gts_for_rule(gts: List[Dict[str, Any]], target_rule_id: str) -> List[Dict[str, Any]]:
    has_typed = any((g.get("label") or "alert") not in ("", "alert") for g in gts)
    if has_typed:
        return [g for g in gts if (g.get("label") or "") == target_rule_id]
    return [g for g in gts if (g.get("label") or "alert") in ("", "alert")]


def _compute_prf(tp: int, fp: int, fn: int, gt_count: int) -> Tuple[float, float, float]:
    precision = tp / (tp + fp) if (tp + fp) > 0 else (1.0 if gt_count == 0 else 0.0)
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
    return round(precision, 4), round(recall, 4), round(f1, 4)


def _match_video_events(
    preds: List[Dict[str, Any]],
    gts: List[Dict[str, Any]],
    rule_id: Optional[str],
    iou_threshold: float,
    tolerance_sec: float,
) -> Dict[str, Any]:
    if rule_id:
        f_preds = [p for p in preds if _event_rule_key(p) == rule_id]
        f_gts = _select_gts_for_rule(gts, rule_id)
        m = match_intervals(
            f_preds,
            f_gts,
            iou_threshold=iou_threshold,
            tolerance_sec=tolerance_sec,
            rule_id_hint=rule_id,
        )
        return {
            **m,
            "pred_count": len(f_preds),
            "gt_count": len(f_gts),
            "per_rule": {
                rule_id: {
                    "pred_count": len(f_preds),
                    "gt_count": len(f_gts),
                    "tp": m["tp"],
                    "fp": m["fp"],
                    "fn": m["fn"],
                }
            },
        }

    typed_rules = sorted({str(g.get("label")) for g in gts if (g.get("label") or "alert") not in ("", "alert")})
    if not typed_rules:
        m = match_intervals(preds, gts, iou_threshold=iou_threshold, tolerance_sec=tolerance_sec)
        return {
            **m,
            "pred_count": len(preds),
            "gt_count": len(gts),
            "per_rule": {},
        }

    preds_by_rule: Dict[str, List[Dict[str, Any]]] = {}
    for p in preds:
        preds_by_rule.setdefault(_event_rule_key(p), []).append(p)

    tp_pred_ids: List[str] = []
    fp_pred_ids: List[str] = []
    fn_gt_ids: List[str] = []
    all_matches: List[Dict[str, Any]] = []
    tp = fp = fn = 0
    per_rule: Dict[str, Dict[str, int]] = {}

    for rid in typed_rules:
        r_preds = preds_by_rule.get(rid, [])
        r_gts = [g for g in gts if g.get("label") == rid]
        m = match_intervals(
            r_preds,
            r_gts,
            iou_threshold=iou_threshold,
            tolerance_sec=tolerance_sec,
            rule_id_hint=rid,
        )
        tp += m["tp"]
        fp += m["fp"]
        fn += m["fn"]
        tp_pred_ids.extend(m["tp_pred_ids"])
        fp_pred_ids.extend(m["fp_pred_ids"])
        fn_gt_ids.extend(m["fn_gt_ids"])
        for md in m["matches"]:
            all_matches.append({**md, "rule_id": rid})
        per_rule[rid] = {
            "pred_count": len(r_preds),
            "gt_count": len(r_gts),
            "tp": m["tp"],
            "fp": m["fp"],
            "fn": m["fn"],
        }

    other_preds = [p for rid, plist in preds_by_rule.items() if rid not in typed_rules for p in plist]
    generic_gts = [g for g in gts if (g.get("label") or "alert") in ("", "alert")]
    if generic_gts:
        m = match_intervals(other_preds, generic_gts, iou_threshold=iou_threshold, tolerance_sec=tolerance_sec)
        tp += m["tp"]
        fp += m["fp"]
        fn += m["fn"]
        tp_pred_ids.extend(m["tp_pred_ids"])
        fp_pred_ids.extend(m["fp_pred_ids"])
        fn_gt_ids.extend(m["fn_gt_ids"])
        all_matches.extend(m["matches"])
    elif other_preds:
        for rid, plist in preds_by_rule.items():
            if rid not in typed_rules:
                fp += len(plist)
                fp_pred_ids.extend([p["id"] for p in plist if p.get("id")])
                per_rule[rid] = {
                    "pred_count": len(plist),
                    "gt_count": 0,
                    "tp": 0,
                    "fp": len(plist),
                    "fn": 0,
                }

    precision, recall, f1 = _compute_prf(tp, fp, fn, len(gts))
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "pred_count": len(preds),
        "gt_count": len(gts),
        "matches": all_matches,
        "tp_pred_ids": tp_pred_ids,
        "fp_pred_ids": fp_pred_ids,
        "fn_gt_ids": fn_gt_ids,
        "per_rule": per_rule,
    }


def evaluate_run(
    run_id: str,
    rule_id: Optional[str] = None,
    iou_threshold: float = 0.5,
    tolerance_sec: float = 0.0,
) -> Dict[str, Any]:
    """Evaluate all videos in a run against stored Ground Truth annotations (optionally scoped by rule_id)."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise KeyError(f"Run not found: {run_id}")

    videos = list_videos(run_id)
    total_tp = 0
    total_fp = 0
    total_fn = 0
    annotated_videos = 0
    total_preds = 0
    total_gts = 0

    tp_pred_ids: List[str] = []
    fp_pred_ids: List[str] = []
    fn_gt_ids: List[str] = []
    match_details: List[Dict[str, Any]] = []
    per_video: List[Dict[str, Any]] = []
    per_rule_acc: Dict[str, Dict[str, int]] = {}

    for v in videos:
        preds = list_events(v["id"])
        gts = list_ground_truth(v["id"])
        res = _match_video_events(
            preds,
            gts,
            rule_id=rule_id,
            iou_threshold=iou_threshold,
            tolerance_sec=tolerance_sec,
        )
        total_preds += res["pred_count"]
        total_gts += res["gt_count"]
        if res["gt_count"] > 0:
            annotated_videos += 1

        total_tp += res["tp"]
        total_fp += res["fp"]
        total_fn += res["fn"]
        tp_pred_ids.extend(res["tp_pred_ids"])
        fp_pred_ids.extend(res["fp_pred_ids"])
        fn_gt_ids.extend(res["fn_gt_ids"])
        match_details.extend(res.get("matches", []))

        for rid, stats in res["per_rule"].items():
            cur = per_rule_acc.setdefault(rid, {"pred_count": 0, "gt_count": 0, "tp": 0, "fp": 0, "fn": 0})
            for k in ("pred_count", "gt_count", "tp", "fp", "fn"):
                cur[k] += stats[k]

        per_video.append(
            {
                "video_id": v["id"],
                "filename": v["filename"],
                "pred_count": res["pred_count"],
                "gt_count": res["gt_count"],
                "tp": res["tp"],
                "fp": res["fp"],
                "fn": res["fn"],
                "precision": res["precision"],
                "recall": res["recall"],
                "f1": res["f1"],
            }
        )

    precision, recall, f1 = _compute_prf(total_tp, total_fp, total_fn, total_gts)
    per_rule_summary: Dict[str, Dict[str, Any]] = {}
    for rid, s in per_rule_acc.items():
        rp, rr, rf1 = _compute_prf(s["tp"], s["fp"], s["fn"], s["gt_count"])
        per_rule_summary[rid] = {**s, "precision": rp, "recall": rr, "f1": rf1}

    tiou_vals = [float(md["tiou"]) for md in match_details if isinstance(md.get("tiou"), (int, float))]
    mean_tiou = round(sum(tiou_vals) / len(tiou_vals), 4) if tiou_vals else 0.0

    return {
        "run_id": run_id,
        "rule_id": rule_id,
        "video_count": len(videos),
        "annotated_video_count": annotated_videos,
        "pred_count": total_preds,
        "gt_count": total_gts,
        "tp": total_tp,
        "fp": total_fp,
        "fn": total_fn,
        "precision": precision,
        "recall": recall,
        "f1": f1,
        "mean_tiou": mean_tiou,
        "iou_threshold": iou_threshold,
        "tolerance_sec": tolerance_sec,
        "tp_pred_ids": tp_pred_ids,
        "fp_pred_ids": fp_pred_ids,
        "fn_gt_ids": fn_gt_ids,
        "match_details": match_details,
        "per_video": per_video,
        "per_rule": per_rule_summary,
    }


def _build_conf_grid(base_conf_threshold: float, upper: float = 0.92, steps: int = 5) -> List[float]:
    """Anchor min_conf sweep values at or above the project's inference conf_threshold."""
    low = round(max(0.15, min(0.88, float(base_conf_threshold))), 2)
    hi = max(round(min(0.96, max(upper, low + 0.08)), 2), low)
    if steps <= 1 or hi <= low:
        return [low]
    step_size = (hi - low) / (steps - 1)
    vals = sorted({round(min(0.98, low + i * step_size), 2) for i in range(steps)})
    return vals


def _build_scaled_float_grid(cur_val: float, floor_vals: List[float], min_val: float = 0.2) -> List[float]:
    val = max(min_val, float(cur_val or min_val))
    if val <= 3.5:
        return sorted({round(max(min_val, v), 2) for v in [*floor_vals, val]})[:6]
    return sorted({round(max(min_val, val * m), 2) for m in (0.1, 0.25, 0.5, 0.75, 1.0, 1.25)})


def _build_scaled_int_grid(cur_val: int, floor_vals: List[int]) -> List[int]:
    val = max(1, int(cur_val or 1))
    if val <= 10:
        return sorted({max(1, v) for v in [*floor_vals, val]})[:6]
    return sorted({max(1, int(round(val * m))) for m in (0.2, 0.4, 0.7, 1.0, 1.3)})


def _default_sweep_grid(
    rule_id: str,
    base_params: Dict[str, Any],
    base_conf_threshold: float = 0.25,
) -> Dict[str, List[Any]]:
    conf_grid = _build_conf_grid(base_conf_threshold)
    if rule_id == "builtin.roi_zone":
        return {
            "min_conf": conf_grid,
            "dwell_seconds": _build_scaled_float_grid(
                float(base_params.get("dwell_seconds", 1.5)),
                [0.5, 1.0, 1.5, 2.5, 4.0],
            ),
        }
    if rule_id == "builtin.threshold_filter":
        return {
            "min_conf": conf_grid,
            "consecutive_frames": _build_scaled_int_grid(
                int(base_params.get("consecutive_frames", 3)),
                [1, 3, 5, 10, 15],
            ),
        }
    if rule_id == "builtin.line_crossing":
        return {"min_conf": conf_grid}
    if rule_id == "custom.littering":
        return {
            "min_conf": conf_grid,
            "abandon_seconds": _build_scaled_float_grid(
                float(base_params.get("abandon_seconds", 2.0)),
                [1.0, 2.0, 3.0, 5.0],
            ),
        }
    # Generic numeric sweep on first up to 2 numeric params
    grid: Dict[str, List[Any]] = {}
    for k, v in base_params.items():
        if isinstance(v, bool):
            continue
        if isinstance(v, int):
            grid[k] = _build_scaled_int_grid(v, [1, 3, 5, 10])
        elif isinstance(v, float):
            if "conf" in k.lower():
                grid[k] = conf_grid
            else:
                grid[k] = _build_scaled_float_grid(v, [0.5, 1.0, 2.0, 4.0])
        if len(grid) >= 2:
            break
    return grid


def _infer_run_source_stride(
    run_rec: Dict[str, Any],
    preloaded_frames: Optional[List[List[Tuple[int, float, List[Detection]]]]] = None,
) -> int:
    summary = run_rec.get("summary") or {}
    snap = run_rec.get("config_snapshot") or {}
    if summary.get("frame_stride"):
        return max(1, int(summary["frame_stride"]))
    if snap.get("frame_stride"):
        return max(1, int(snap["frame_stride"]))
    if preloaded_frames:
        change_indices: List[int] = []
        for frames in preloaded_frames:
            if len(frames) < 12:
                continue
            prev_d: Optional[List[Any]] = None
            for f_idx, _, dets in frames:
                cur_d = [(d.cls_id, round(d.conf, 3), tuple(round(x, 1) for x in d.bbox)) for d in dets]
                if prev_d is not None and cur_d != prev_d:
                    change_indices.append(int(f_idx))
                prev_d = cur_d
        if len(change_indices) >= 10:
            for candidate in (5, 3, 2):
                aligned = sum(1 for fi in change_indices if fi % candidate == 0)
                if aligned / len(change_indices) >= 0.95:
                    return candidate
    return 1


def _resolve_run_yolo_timing(
    run_rec: Dict[str, Any],
    total_frames: int,
    source_stride: int,
) -> Tuple[float, str]:
    """Return (single_pass_measured_or_est_yolo_ms_at_1x, timing_source).

    Prefer exact recorded pure-YOLO inference time (excluding pauses & playback rate delays).
    """
    summary = run_rec.get("summary") or {}
    yolo_ms = float(summary.get("yolo_infer_ms") or 0.0)
    infer_calls = int(summary.get("infer_calls") or 0)
    if yolo_ms > 0.0 and infer_calls > 0:
        per_call_ms = yolo_ms / infer_calls
        return round(per_call_ms * max(1, total_frames), 1), "measured_infer_ms"

    started = run_rec.get("started_at")
    finished = run_rec.get("finished_at")
    if started and finished:
        try:
            dt = (datetime.fromisoformat(finished) - datetime.fromisoformat(started)).total_seconds()
            if dt > 0.05:
                # Scale by source_stride to normalize back to 1x, clearly labeled as wall-clock estimate
                return round(dt * 1000.0 * max(1, source_stride), 1), "wall_clock_estimate"
        except Exception:
            pass
    return round(max(1.0, total_frames) * 80.0, 1), "heuristic_fallback"


def _compute_average_precision(results: List[Dict[str, Any]]) -> float:
    """Compute all-point interpolated Average Precision (PR-envelope area) across sweep points."""
    if not results:
        return 0.0
    max_p_by_r: Dict[float, float] = {}
    for pt in results:
        r = float(pt.get("recall", 0.0))
        p = float(pt.get("precision", 0.0))
        if r not in max_p_by_r or p > max_p_by_r[r]:
            max_p_by_r[r] = p
    sorted_pts = sorted(max_p_by_r.items(), key=lambda x: x[0])
    if not sorted_pts:
        return 0.0
    recalls = [pt[0] for pt in sorted_pts]
    precisions = [pt[1] for pt in sorted_pts]
    # Monotonic decreasing precision envelope from right to left (VOC/COCO standard)
    for i in range(len(precisions) - 2, -1, -1):
        if precisions[i + 1] > precisions[i]:
            precisions[i] = precisions[i + 1]
    ap = 0.0
    prev_r = 0.0
    for r, p in zip(recalls, precisions):
        ap += max(0.0, r - prev_r) * p
        prev_r = r
    return round(ap, 4)


def _sweep_single_rule_on_preloaded(
    target_rule_cfg: Dict[str, Any],
    base_conf_threshold: float,
    preloaded_raw: List[Dict[str, Any]],
    rois: List[Dict[str, Any]],
    registry: RuleRegistry,
    run_id: str,
    run_rec: Dict[str, Any],
    enabled_rules: List[Dict[str, Any]],
    total_frames: int,
    param_grid: Optional[Dict[str, List[Any]]],
    iou_threshold: float,
    tolerance_sec: float,
) -> Dict[str, Any]:
    target_rule_id = target_rule_cfg["rule_id"]
    effective_grid = (
        param_grid
        if param_grid
        else _default_sweep_grid(
            target_rule_id,
            target_rule_cfg.get("params", {}),
            base_conf_threshold=base_conf_threshold,
        )
    )
    if not effective_grid:
        raise ValueError(f"此規則沒有可掃描的數值參數: {target_rule_id}")

    keys = list(effective_grid.keys())
    value_lists = [effective_grid[k] for k in keys]
    combos = [dict(zip(keys, prod)) for prod in itertools.product(*value_lists)][:64]
    if not combos:
        raise ValueError("參數組合為空。")

    total_gts = 0
    per_video_items: List[Dict[str, Any]] = []
    for item in preloaded_raw:
        gts = _select_gts_for_rule(item["raw_gts"], target_rule_id)
        total_gts += len(gts)
        per_video_items.append({"video": item["video"], "frames": item["frames"], "gts": gts})

    results: List[Dict[str, Any]] = []
    sweep_t0 = time.perf_counter()

    for combo in combos:
        isolated_rule_cfg = copy.deepcopy(target_rule_cfg)
        isolated_rule_cfg["enabled"] = True
        isolated_rule_cfg.setdefault("params", {}).update(combo)
        rules_cfg = [isolated_rule_cfg]

        combo_t0 = time.perf_counter()
        tp = fp = fn = total_alerts = 0

        for item in per_video_items:
            v = item["video"]
            rule_instances = registry.build_rule_instances(rules_cfg)
            for _, r in rule_instances:
                r.on_start(v)
            rule_states: Dict[str, Dict[str, Any]] = {}
            acc = EventAccumulator()
            fps = float(v.get("fps") or 30.0)
            w = int(v.get("width") or 0)
            h = int(v.get("height") or 0)

            for f_idx, t_sec, dets in item["frames"]:
                rr_list, _, _ = evaluate_rules_on_frame(
                    rule_instances=rule_instances,
                    rule_states=rule_states,
                    frame_idx=f_idx,
                    timestamp=t_sec,
                    fps=fps,
                    width=w,
                    height=h,
                    detections=dets,
                    rois=rois,
                )
                acc.update(f_idx, t_sec, rr_list)
            preds = acc.flush()
            total_alerts += len(preds)
            m = match_intervals(
                preds,
                item["gts"],
                iou_threshold=iou_threshold,
                tolerance_sec=tolerance_sec,
                rule_id_hint=target_rule_id,
            )
            tp += m["tp"]
            fp += m["fp"]
            fn += m["fn"]

        precision, recall, f1 = _compute_prf(tp, fp, fn, total_gts)
        combo_ms = (time.perf_counter() - combo_t0) * 1000.0
        results.append(
            {
                "params": combo,
                "tp": tp,
                "fp": fp,
                "fn": fn,
                "total_alerts": total_alerts,
                "precision": precision,
                "recall": recall,
                "f1": f1,
                "elapsed_ms": round(combo_ms, 2),
            }
        )

    total_sweep_ms = round((time.perf_counter() - sweep_t0) * 1000.0, 2)
    avg_recompute_ms = round(total_sweep_ms / max(1, len(results)), 2)
    source_stride = _infer_run_source_stride(run_rec, [item["frames"] for item in preloaded_raw])
    est_yolo_1x_ms, timing_source = _resolve_run_yolo_timing(run_rec, total_frames, source_stride)
    est_yolo_single_ms = round(est_yolo_1x_ms / max(1, source_stride), 1)
    est_yolo_sweep_ms = round(est_yolo_single_ms * len(results), 1)
    speedup_vs_yolo = round(est_yolo_sweep_ms / max(0.5, total_sweep_ms), 1)
    best = max(results, key=lambda x: (x["f1"], x["precision"], -x["fp"]))
    ap = _compute_average_precision(results)

    return {
        "run_id": run_id,
        "rule_id": target_rule_id,
        "param_keys": keys,
        "default_grid": effective_grid,
        "conf_threshold": round(base_conf_threshold, 2),
        "iou_threshold": iou_threshold,
        "tolerance_sec": tolerance_sec,
        "ap": ap,
        "available_rules": [
            {"rule_id": r["rule_id"], "params": r.get("params", {})} for r in enabled_rules
        ],
        "combo_count": len(results),
        "total_frames": total_frames,
        "source_stride": source_stride,
        "gt_count": total_gts,
        "total_sweep_ms": total_sweep_ms,
        "avg_recompute_ms": avg_recompute_ms,
        "estimated_yolo_single_ms": est_yolo_single_ms,
        "estimated_yolo_sweep_ms": est_yolo_sweep_ms,
        "yolo_timing_source": timing_source,
        "speedup_vs_yolo": speedup_vs_yolo,
        "best": best,
        "results": results,
    }


def _preload_run_cache_and_gts(run_id: str) -> Tuple[List[Dict[str, Any]], int]:
    videos = list_videos(run_id)
    preloaded_raw: List[Dict[str, Any]] = []
    total_frames = 0
    for v in videos:
        raw_frames = read_cache_frames(v["cache_path"]) if v.get("cache_path") else []
        parsed_frames = [
            (
                int(item["frame_idx"]),
                float(item["t"]),
                [Detection.from_dict(d) for d in item.get("detections", [])],
            )
            for item in raw_frames
        ]
        total_frames += len(parsed_frames)
        preloaded_raw.append(
            {
                "video": v,
                "frames": parsed_frames,
                "raw_gts": list_ground_truth(v["id"]),
            }
        )
    return preloaded_raw, total_frames


def sweep_run_parameters(
    run_id: str,
    registry: RuleRegistry,
    rule_id: Optional[str] = None,
    param_grid: Optional[Dict[str, List[Any]]] = None,
    iou_threshold: float = 0.5,
    tolerance_sec: float = 0.0,
) -> Dict[str, Any]:
    """Sweep multiple parameter combinations for one rule over cached detections without re-running YOLO."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise KeyError(f"Run not found: {run_id}")
    project = get_project(run_rec["project_id"])
    if not project:
        raise KeyError(f"Project not found: {run_rec['project_id']}")

    base_project = {**project, **(run_rec.get("config_snapshot") or {})}
    enabled_rules = [r for r in base_project.get("rules", []) if r.get("enabled")]
    if not enabled_rules:
        raise ValueError("此執行批次沒有啟用任何規則，無法進行參數掃描。")

    target_rule_cfg = (
        next((r for r in enabled_rules if r.get("rule_id") == rule_id), None)
        if rule_id
        else enabled_rules[0]
    )
    if not target_rule_cfg:
        raise ValueError(f"找不到啟用的規則: {rule_id}")

    preloaded_raw, total_frames = _preload_run_cache_and_gts(run_id)
    return _sweep_single_rule_on_preloaded(
        target_rule_cfg=target_rule_cfg,
        base_conf_threshold=float(base_project.get("conf_threshold", 0.25)),
        preloaded_raw=preloaded_raw,
        rois=base_project.get("rois", []),
        registry=registry,
        run_id=run_id,
        run_rec=run_rec,
        enabled_rules=enabled_rules,
        total_frames=total_frames,
        param_grid=param_grid,
        iou_threshold=iou_threshold,
        tolerance_sec=tolerance_sec,
    )


def sweep_all_rules(
    run_id: str,
    registry: RuleRegistry,
    iou_threshold: float = 0.5,
    tolerance_sec: float = 0.0,
) -> Dict[str, Any]:
    """Sweep EVERY enabled rule independently against its own GTs so multi-rule PR curves run together."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise KeyError(f"Run not found: {run_id}")
    project = get_project(run_rec["project_id"])
    if not project:
        raise KeyError(f"Project not found: {run_rec['project_id']}")

    base_project = {**project, **(run_rec.get("config_snapshot") or {})}
    enabled_rules = [r for r in base_project.get("rules", []) if r.get("enabled")]
    if not enabled_rules:
        raise ValueError("此執行批次沒有啟用任何規則，無法進行參數掃描。")

    preloaded_raw, total_frames = _preload_run_cache_and_gts(run_id)
    rois = base_project.get("rois", [])
    base_conf = float(base_project.get("conf_threshold", 0.25))

    sweeps: List[Dict[str, Any]] = []
    for rcfg in enabled_rules:
        try:
            sw = _sweep_single_rule_on_preloaded(
                target_rule_cfg=rcfg,
                base_conf_threshold=base_conf,
                preloaded_raw=preloaded_raw,
                rois=rois,
                registry=registry,
                run_id=run_id,
                run_rec=run_rec,
                enabled_rules=enabled_rules,
                total_frames=total_frames,
                param_grid=None,
                iou_threshold=iou_threshold,
                tolerance_sec=tolerance_sec,
            )
            sweeps.append(sw)
        except ValueError:
            continue

    annotated_sweeps = [s for s in sweeps if s.get("gt_count", 0) > 0]
    macro_ap = (
        round(sum(s["ap"] for s in annotated_sweeps) / len(annotated_sweeps), 4)
        if annotated_sweeps
        else 0.0
    )
    macro_f1 = (
        round(sum(s["best"]["f1"] for s in annotated_sweeps) / len(annotated_sweeps), 4)
        if annotated_sweeps
        else 0.0
    )
    total_ms = round(sum(s["total_sweep_ms"] for s in sweeps), 2)
    return {
        "run_id": run_id,
        "conf_threshold": round(base_conf, 2),
        "iou_threshold": iou_threshold,
        "tolerance_sec": tolerance_sec,
        "total_frames": total_frames,
        "total_sweep_ms": total_ms,
        "macro_ap": macro_ap,
        "macro_f1": macro_f1,
        "sweeps": sweeps,
    }


def compare_runs(run_id_a: str, run_id_b: str) -> Dict[str, Any]:
    """Compare config snapshots, per-video event counts, and metrics between two runs (WBS-B2)."""
    run_a = get_run(run_id_a)
    run_b = get_run(run_id_b)
    if not run_a:
        raise KeyError(f"Run A not found: {run_id_a}")
    if not run_b:
        raise KeyError(f"Run B not found: {run_id_b}")

    eval_a = evaluate_run(run_id_a)
    eval_b = evaluate_run(run_id_b)
    vids_a = {v["filename"]: v for v in list_videos(run_id_a)}
    vids_b = {v["filename"]: v for v in list_videos(run_id_b)}
    all_names = sorted(set(vids_a.keys()) | set(vids_b.keys()))

    video_diffs: List[Dict[str, Any]] = []
    for name in all_names:
        va = vids_a.get(name)
        vb = vids_b.get(name)
        ca = int(va["alert_count"]) if va else 0
        cb = int(vb["alert_count"]) if vb else 0
        video_diffs.append(
            {
                "filename": name,
                "video_id_a": va["id"] if va else None,
                "video_id_b": vb["id"] if vb else None,
                "alerts_a": ca,
                "alerts_b": cb,
                "delta": cb - ca,
                "events_a": list_events(va["id"]) if va else [],
                "events_b": list_events(vb["id"]) if vb else [],
            }
        )

    return {
        "run_a": run_a,
        "run_b": run_b,
        "eval_a": eval_a,
        "eval_b": eval_b,
        "video_diffs": video_diffs,
    }


def benchmark_run_strides(
    run_id: str,
    registry: RuleRegistry,
    strides: Optional[List[int]] = None,
) -> Dict[str, Any]:
    """Analyze stride trade-offs (1x/2x/3x/5x) honestly separating measured inference timing from cached downsampling."""
    run_rec = get_run(run_id)
    if not run_rec:
        raise KeyError(f"Run not found: {run_id}")
    project = get_project(run_rec["project_id"])
    if not project:
        raise KeyError(f"Project not found: {run_rec['project_id']}")

    eff_project = {**project, **(run_rec.get("config_snapshot") or {})}
    rules_cfg = eff_project.get("rules", [])
    rois = eff_project.get("rois", [])
    stride_list = strides or [1, 2, 3, 5]

    videos = list_videos(run_id)
    cached_videos: List[Tuple[Dict[str, Any], List[Tuple[int, float, List[Detection]]], List[Dict[str, Any]]]] = []
    total_frames = 0
    for v in videos:
        raw = read_cache_frames(v["cache_path"]) if v.get("cache_path") else []
        parsed = [
            (int(item["frame_idx"]), float(item["t"]), [Detection.from_dict(d) for d in item.get("detections", [])])
            for item in raw
        ]
        gts = list_ground_truth(v["id"])
        total_frames += len(parsed)
        cached_videos.append((v, parsed, gts))

    source_stride = _infer_run_source_stride(run_rec, [frames for _, frames, _ in cached_videos])
    est_1x_ms, timing_source = _resolve_run_yolo_timing(run_rec, total_frames, source_stride)
    baseline_alerts = 0
    rows: List[Dict[str, Any]] = []

    for stride in stride_list:
        s = max(1, int(stride))
        if s < source_stride:
            rows.append(
                {
                    "frame_stride": s,
                    "yolo_calls": 0,
                    "estimated_total_ms": None,
                    "estimated_fps": None,
                    "recompute_ms": 0.0,
                    "total_alerts": None,
                    "recall": None,
                    "data_mode": "invalid_upsample",
                    "note": f"原始快取為 {source_stride}x 抽幀，無法回推更密集的 {s}x",
                }
            )
            continue

        t0 = time.perf_counter()
        total_alerts = 0
        tp = fp = fn = 0
        yolo_calls = 0

        for v, frames, gts in cached_videos:
            rule_instances = registry.build_rule_instances(rules_cfg)
            for _, r in rule_instances:
                r.on_start(v)
            rule_states: Dict[str, Dict[str, Any]] = {}
            acc = EventAccumulator()
            fps = float(v.get("fps") or 30.0)
            w = int(v.get("width") or 0)
            h = int(v.get("height") or 0)
            last_dets: List[Detection] = []

            for f_idx, t_sec, dets in frames:
                if f_idx % s == 0:
                    last_dets = dets
                    yolo_calls += 1
                used_dets = last_dets
                rr_list, _, _ = evaluate_rules_on_frame(
                    rule_instances=rule_instances,
                    rule_states=rule_states,
                    frame_idx=f_idx,
                    timestamp=t_sec,
                    fps=fps,
                    width=w,
                    height=h,
                    detections=used_dets,
                    rois=rois,
                )
                acc.update(f_idx, t_sec, rr_list)
            preds = acc.flush()
            total_alerts += len(preds)
            m = match_intervals(preds, gts)
            tp += m["tp"]
            fp += m["fp"]
            fn += m["fn"]

        if baseline_alerts == 0 and total_alerts > 0:
            baseline_alerts = total_alerts
        recompute_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        est_yolo_ms = round(est_1x_ms / s, 1)
        est_fps = round((total_frames / max(0.001, est_yolo_ms / 1000.0)), 1) if total_frames > 0 else 0.0
        recall_vs_gt = round(tp / (tp + fn), 4) if (tp + fn) > 0 else (
            round(min(1.0, total_alerts / baseline_alerts), 4) if baseline_alerts > 0 else 1.0
        )
        if s == source_stride and timing_source == "measured_infer_ms":
            data_mode = "measured"
            note = "實測純 YOLO 推論耗時（排除暫停與調速延遲）"
        elif timing_source == "measured_infer_ms":
            data_mode = "simulated_downsample"
            note = f"由 {source_stride}x 快取降採樣模擬（依單幀實測 YOLO 耗時推估吞吐）"
        else:
            data_mode = "estimated_legacy"
            note = f"舊版執行未紀錄純推論計時，依總耗時推估（基準抽幀 {source_stride}x）"
        rows.append(
            {
                "frame_stride": s,
                "yolo_calls": yolo_calls,
                "estimated_total_ms": est_yolo_ms,
                "estimated_fps": est_fps,
                "recompute_ms": recompute_ms,
                "total_alerts": total_alerts,
                "recall": recall_vs_gt,
                "data_mode": data_mode,
                "note": note,
            }
        )

    return {
        "run_id": run_id,
        "imgsz": eff_project.get("imgsz", 640),
        "source_stride": source_stride,
        "yolo_timing_source": timing_source,
        "total_frames": total_frames,
        "rows": rows,
    }
