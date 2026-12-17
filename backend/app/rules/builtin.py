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
    description = "統計追蹤目標跨越指定線段（進入 A→B / 離開 B→A）的次數，支援單向或雙向同時計算進入與離開人數。"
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
                dir_label = "進入" if direction == "A_to_B" else "離開"
                crossed_now.append(f"#{d.track_id}({dir_label})")
                overlays.append(
                    OverlayBox(
                        bbox=d.bbox,
                        color="#2563eb" if direction == "A_to_B" else "#f59e0b",
                        label=f"{dir_label} {direction} #{d.track_id}",
                    )
                )

        entering = counts.get("A_to_B", 0)
        leaving = counts.get("B_to_A", 0)
        total = entering + leaving
        net_count = entering - leaving
        triggered = len(crossed_now) > 0
        if direction_filter == "both":
            summary = f"進入 {entering} · 離開 {leaving} · 場內淨人數 {net_count:+d}"
        elif direction_filter == "A_to_B":
            summary = f"進入(A→B) {entering}"
        else:
            summary = f"離開(B→A) {leaving}"

        return RuleResult(
            triggered=triggered,
            level="alert" if triggered else "ok",
            message=f"越線觸發: {', '.join(crossed_now)} | {summary}" if triggered else summary,
            metrics={
                "entering": entering,
                "leaving": leaving,
                "net_count": net_count,
                "a_to_b": entering,
                "b_to_a": leaving,
                "total_cross": total,
            },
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


class LitteringRule(BaseRule):
    """A4: Dedicated littering rule tracking person-object separation, stationary dwell, and person departure."""

    rule_id = "builtin.littering"
    name = "亂丟垃圾行為分析 (人-物分離)"
    description = "偵測物件曾靠近行人後留在原地靜止超過門檻秒數，且該行人已遠離或離開畫面時觸發警報（COCO 預設類別：bottle/cup/backpack/handbag/suitcase；自訂權重可另填 bag,box,waste）。"
    params = {
        "person_class": "person",
        "trash_classes": "bottle,cup,backpack,handbag,suitcase",
        "roi_name": "",
        "min_conf": 0.25,
        "assoc_distance_px": 140,
        "separation_px": 160,
        "stationary_px": 25,
        "abandon_seconds": 1.5,
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        person_cls = str(self.params.get("person_class", "person"))
        trash_cls = str(self.params.get("trash_classes", "bottle,cup,backpack,handbag,suitcase,bag,box,waste"))
        roi_name = str(self.params.get("roi_name", "")).strip()
        min_conf = float(self.params.get("min_conf", 0.25))
        assoc_dist = float(self.params.get("assoc_distance_px", 140))
        sep_dist = float(self.params.get("separation_px", 160))
        stat_px = float(self.params.get("stationary_px", 25))
        abandon_sec = float(self.params.get("abandon_seconds", 1.5))

        persons = ctx.filter(cls=person_cls, min_conf=min_conf)
        candidates = ctx.filter(
            cls=trash_cls,
            min_conf=min_conf,
            in_roi=roi_name if roi_name else None,
        )

        # Persistent per-object registry stored cleanly inside ctx.state
        tracked_items: Dict[str, Dict[str, Any]] = ctx.state.setdefault("litter_items", {})
        overlays: List[Any] = []
        alerts = 0
        warn_count = 0
        active_keys = set()

        for idx, obj in enumerate(candidates):
            key = (
                f"track_{obj.track_id}"
                if obj.track_id is not None
                else f"pos_{int(obj.center[0] // 40)}_{int(obj.center[1] // 40)}_{idx}"
            )
            active_keys.add(key)

            nearest_person = None
            nearest_dist = float("inf")
            for p in persons:
                d_px = ctx.distance(p, obj)
                if d_px < nearest_dist:
                    nearest_dist = d_px
                    nearest_person = p

            rec = tracked_items.get(key)
            if rec is None:
                rec = {
                    "anchor_pos": obj.center,
                    "stationary_since": ctx.timestamp,
                    "had_person_nearby": nearest_dist <= assoc_dist,
                    "person_left": False,
                }
                tracked_items[key] = rec
            else:
                if nearest_dist <= assoc_dist:
                    rec["had_person_nearby"] = True
                    rec["person_left"] = False
                elif rec["had_person_nearby"] and (nearest_person is None or nearest_dist >= sep_dist):
                    rec["person_left"] = True

                # Reset stationary clock if item moved significantly
                move_dist = ((obj.center[0] - rec["anchor_pos"][0]) ** 2 + (obj.center[1] - rec["anchor_pos"][1]) ** 2) ** 0.5
                if move_dist > stat_px:
                    rec["anchor_pos"] = obj.center
                    rec["stationary_since"] = ctx.timestamp

            dwell = max(0.0, ctx.timestamp - float(rec["stationary_since"]))
            abandoned = bool(rec["had_person_nearby"] and rec["person_left"])
            is_alert = abandoned and dwell >= abandon_sec

            if is_alert:
                alerts += 1
                overlays.append(
                    OverlayBox(
                        bbox=obj.bbox,
                        color="#ef4444",
                        label=f"疑似遺留物 {dwell:.1f}s",
                        thickness=3,
                    )
                )
            elif abandoned or rec["had_person_nearby"]:
                warn_count += 1
                overlays.append(
                    OverlayBox(
                        bbox=obj.bbox,
                        color="#f59e0b",
                        label=f"{obj.cls_name} 滯留 {dwell:.1f}s",
                    )
                )
                if nearest_person is not None and nearest_dist <= sep_dist * 1.5:
                    overlays.append(OverlayLine(p1=nearest_person.center, p2=obj.center, color="#f59e0b"))

        # Prune stale keys after disappearing
        for old_k in list(tracked_items.keys()):
            if old_k not in active_keys:
                del tracked_items[old_k]

        triggered = alerts > 0
        level = "alert" if triggered else ("warn" if warn_count > 0 else "ok")
        msg = (
            f"偵測 {alerts} 件物件於行人離開後滯留原地 (>{abandon_sec:.1f}s)"
            if triggered
            else f"監控物件 {len(candidates)} 件 · 關聯行人 {len(persons)} 名"
        )
        return RuleResult(
            triggered=triggered,
            level=level,
            message=msg,
            metrics={
                "candidate_objects": len(candidates),
                "persons": len(persons),
                "abandoned_alerts": alerts,
            },
            overlays=overlays,
        )


BUILTIN_RULE_CLASSES = [
    ThresholdFilterRule,
    RoiZoneRule,
    LineCrossingRule,
    ObjectRelationRule,
    LitteringRule,
]
