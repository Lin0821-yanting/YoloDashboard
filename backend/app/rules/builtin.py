from typing import Any, Dict, List

from app.rules.base import (
    BaseRule,
    FrameContext,
    OverlayBox,
    OverlayLine,
    OverlayText,
    RuleResult,
)


class ThresholdFilterRule(BaseRule):
    rule_id = "builtin.threshold_filter"
    name = "類別與門檻防抖警報"
    description = "依指定類別、信心度與面積過濾物件，連續出現達指定幀數或數量門檻時觸發警報。"
    params = {
        "target_classes": "person",
        "min_conf": 0.4,
        "min_area": 0,
        "min_count": 1,
        "consecutive_frames": 3,
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        matched = ctx.filter(
            cls=str(self.params.get("target_classes", "")),
            min_conf=float(self.params.get("min_conf", 0.4)),
            min_area=float(self.params.get("min_area", 0)),
        )
        min_count = int(self.params.get("min_count", 1))
        req_frames = max(1, int(self.params.get("consecutive_frames", 1)))

        hit = len(matched) >= min_count
        streak = ctx.state.get("streak", 0)
        streak = streak + 1 if hit else 0
        ctx.state["streak"] = streak
        triggered = streak >= req_frames

        overlays = [
            OverlayBox(
                bbox=d.bbox,
                color="#ef4444" if triggered else "#38bdf8",
                label=f"{d.cls_name} {d.conf:.2f}" + (f" #{d.track_id}" if d.track_id is not None else ""),
            )
            for d in matched
        ]
        level = "alert" if triggered else ("warn" if hit else "ok")
        msg = (
            f"目標 {len(matched)} 個連續出現 {streak} 幀 (達門檻 {req_frames})"
            if triggered
            else f"偵測目標 {len(matched)} 個 (連續 {streak}/{req_frames} 幀)"
        )
        return RuleResult(
            triggered=triggered,
            level=level,
            message=msg,
            metrics={"matched_count": len(matched), "streak_frames": streak},
            overlays=overlays,
        )


class RoiZoneRule(BaseRule):
    rule_id = "builtin.roi_zone"
    name = "ROI 區域侵入與停留警報"
    description = "偵測目標是否進入指定多邊形 ROI 區域，並計算累積停留秒數超過門檻時觸發。"
    params = {
        "roi_name": "zone_a",
        "target_classes": "person",
        "min_conf": 0.35,
        "dwell_seconds": 1.5,
        "anchor": "center",
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        roi_name = str(self.params.get("roi_name", "zone_a"))
        anchor = str(self.params.get("anchor", "center"))
        dwell_limit = float(self.params.get("dwell_seconds", 1.5))

        inside = ctx.filter(
            cls=str(self.params.get("target_classes", "")),
            min_conf=float(self.params.get("min_conf", 0.35)),
            in_roi=roi_name,
            anchor=anchor,
        )
        active_ids = set()
        max_dwell = 0.0
        alerts = 0
        overlays = []

        for idx, d in enumerate(inside):
            key = f"roi_{roi_name}_{d.track_id if d.track_id is not None else f'anon_{idx}'}"
            active_ids.add(key)
            dwell = ctx.timer(key, True)
            max_dwell = max(max_dwell, dwell)
            is_alert = dwell >= dwell_limit
            if is_alert:
                alerts += 1
            overlays.append(
                OverlayBox(
                    bbox=d.bbox,
                    color="#ef4444" if is_alert else "#f59e0b",
                    label=f"[{roi_name}] {d.cls_name} {dwell:.1f}s",
                )
            )

        # Reset timers for keys no longer active
        for k in list(ctx._timers.keys()):
            if k.startswith(f"roi_{roi_name}_") and k not in active_ids:
                ctx.timer(k, False)

        triggered = alerts > 0
        level = "alert" if triggered else ("warn" if len(inside) > 0 else "ok")
        msg = (
            f"區域 {roi_name} 觸發 {alerts} 個停留警報 (最長 {max_dwell:.1f}s)"
            if triggered
            else f"區域 {roi_name} 內人數/目標: {len(inside)}"
        )
        return RuleResult(
            triggered=triggered,
            level=level,
            message=msg,
            metrics={"in_roi_count": len(inside), "max_dwell_sec": round(max_dwell, 2), "alerts": alerts},
            overlays=overlays,
        )


class LineCrossingRule(BaseRule):
    rule_id = "builtin.line_crossing"
    name = "虛擬越線計數警報"
    description = "統計追蹤目標跨越指定線段（A→B / B→A）的次數，越線瞬間觸發事件。"
    params = {
        "line_name": "line_1",
        "target_classes": "person",
        "min_conf": 0.35,
        "direction": "both",
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        line_name = str(self.params.get("line_name", "line_1"))
        direction_filter = str(self.params.get("direction", "both"))
        matched = ctx.filter(
            cls=str(self.params.get("target_classes", "")),
            min_conf=float(self.params.get("min_conf", 0.35)),
        )
        counts = ctx.state.setdefault("counts", {"A_to_B": 0, "B_to_A": 0})
        crossed_now: List[str] = []
        overlays = []

        for d in matched:
            direction = ctx.check_line_cross(d, line_name)
            if direction and (direction_filter == "both" or direction_filter == direction):
                counts[direction] = counts.get(direction, 0) + 1
                crossed_now.append(f"#{d.track_id}({direction})")
                overlays.append(
                    OverlayBox(bbox=d.bbox, color="#ef4444", label=f"CROSS {direction} #{d.track_id}")
                )

        triggered = len(crossed_now) > 0
        total = counts.get("A_to_B", 0) + counts.get("B_to_A", 0)
        return RuleResult(
            triggered=triggered,
            level="alert" if triggered else "ok",
            message=f"越線觸發: {', '.join(crossed_now)}" if triggered else f"累計越線: {total}",
            metrics={"a_to_b": counts.get("A_to_B", 0), "b_to_a": counts.get("B_to_A", 0), "total_cross": total},
            overlays=overlays,
        )


class ObjectRelationRule(BaseRule):
    rule_id = "builtin.object_relation"
    name = "多物件配對關係檢查"
    description = "檢查主要物件（如 person）是否包含或鄰近配對物件（如 helmet / vest），缺少配對持續超過門檻即警報。"
    params = {
        "primary_class": "person",
        "required_class": "helmet",
        "min_conf": 0.35,
        "iou_threshold": 0.05,
        "max_distance_px": 0,
        "dwell_seconds": 1.0,
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        primary_cls = str(self.params.get("primary_class", "person"))
        req_cls = str(self.params.get("required_class", "helmet"))
        min_conf = float(self.params.get("min_conf", 0.35))
        iou_thr = float(self.params.get("iou_threshold", 0.05))
        max_dist = float(self.params.get("max_distance_px", 0))
        dwell_limit = float(self.params.get("dwell_seconds", 1.0))

        primaries = ctx.filter(cls=primary_cls, min_conf=min_conf)
        reqs = ctx.filter(cls=req_cls, min_conf=min_conf)

        missing_count = 0
        alerts = 0
        active_keys = set()
        overlays = []

        for idx, p in enumerate(primaries):
            paired = None
            for r in reqs:
                if ctx.contains_or_iou(p, r, iou_thr) or (max_dist > 0 and ctx.distance(p, r) <= max_dist):
                    paired = r
                    break

            key = f"rel_{p.track_id if p.track_id is not None else f'anon_{idx}'}"
            active_keys.add(key)
            if paired is not None:
                ctx.timer(key, False)
                overlays.append(OverlayBox(bbox=p.bbox, color="#22c55e", label=f"{primary_cls}+{req_cls} OK"))
                overlays.append(OverlayLine(p1=p.center, p2=paired.center, color="#22c55e"))
            else:
                missing_count += 1
                dwell = ctx.timer(key, True)
                is_alert = dwell >= dwell_limit
                if is_alert:
                    alerts += 1
                overlays.append(
                    OverlayBox(
                        bbox=p.bbox,
                        color="#ef4444" if is_alert else "#f59e0b",
                        label=f"缺 {req_cls} {dwell:.1f}s",
                    )
                )

        for k in list(ctx._timers.keys()):
            if k.startswith("rel_") and k not in active_keys:
                ctx.timer(k, False)

        triggered = alerts > 0
        level = "alert" if triggered else ("warn" if missing_count > 0 else "ok")
        msg = (
            f"偵測 {alerts} 個 {primary_cls} 缺少 {req_cls}"
            if triggered
            else f"{primary_cls}: {len(primaries)} / 缺少 {req_cls}: {missing_count}"
        )
        return RuleResult(
            triggered=triggered,
            level=level,
            message=msg,
            metrics={"primary_count": len(primaries), "missing_count": missing_count, "alerts": alerts},
            overlays=overlays,
        )


BUILTIN_RULE_CLASSES = [
    ThresholdFilterRule,
    RoiZoneRule,
    LineCrossingRule,
    ObjectRelationRule,
]
