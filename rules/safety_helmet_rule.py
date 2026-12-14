from app.rules.base import BaseRule, FrameContext, OverlayBox, OverlayLine, RuleResult


class SafetyHelmetRule(BaseRule):
    """範例自訂規則：檢查指定 ROI 區域內的人員是否有配戴安全帽，未戴達指定秒數即觸發警報。"""

    rule_id = "custom.safety_helmet"
    name = "未戴安全帽停留警報 (自訂範例)"
    description = "檢查人員框內或鄰近是否有安全帽，持續未戴超過設定秒數觸發警報。"
    params = {
        "roi_name": "",
        "min_conf": 0.4,
        "dwell_seconds": 2.0,
        "iou_threshold": 0.1,
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        roi_name = str(self.params.get("roi_name", "")).strip() or None
        min_conf = float(self.params.get("min_conf", 0.4))
        dwell_seconds = float(self.params.get("dwell_seconds", 2.0))
        iou_thr = float(self.params.get("iou_threshold", 0.1))

        persons = ctx.filter(cls="person", min_conf=min_conf, in_roi=roi_name)
        helmets = ctx.filter(cls="helmet", min_conf=min_conf)

        violations = []
        overlays = []
        active_keys = set()

        for idx, p in enumerate(persons):
            tid = p.track_id if p.track_id is not None else f"anon_{idx}"
            key = f"no_helmet_{tid}"
            active_keys.add(key)

            matched_helmet = next(
                (h for h in helmets if ctx.contains_or_iou(p, h, iou_thr)),
                None,
            )
            dwell = ctx.timer(key=key, active=(matched_helmet is None))

            if matched_helmet is not None:
                overlays.append(OverlayBox(bbox=p.bbox, color="#22c55e", label=f"ID:{tid} OK"))
                overlays.append(OverlayLine(p1=p.center, p2=matched_helmet.center, color="#22c55e"))
            elif dwell >= dwell_seconds:
                violations.append(tid)
                overlays.append(
                    OverlayBox(bbox=p.bbox, color="#ef4444", label=f"ID:{tid} 未戴帽 {dwell:.1f}s")
                )
            else:
                overlays.append(
                    OverlayBox(bbox=p.bbox, color="#f59e0b", label=f"ID:{tid} 觀察中 {dwell:.1f}s")
                )

        for k in list(ctx._timers.keys()):
            if k.startswith("no_helmet_") and k not in active_keys:
                ctx.timer(k, False)

        triggered = len(violations) > 0
        return RuleResult(
            triggered=triggered,
            level="alert" if triggered else ("warn" if len(persons) > len(helmets) else "ok"),
            message=f"偵測到 {len(violations)} 人未戴安全帽" if triggered else "現場人員配戴正常",
            metrics={
                "persons": len(persons),
                "helmets": len(helmets),
                "violations": len(violations),
            },
            overlays=overlays,
        )


class CrowdCountRule(BaseRule):
    """範例自訂規則：畫面或指定區域內目標總數超過門檻時觸發警報。"""

    rule_id = "custom.crowd_count"
    name = "目標數量超限警報 (自訂範例)"
    description = "統計指定類別數量，大於等於 max_count 立即觸發警報。"
    params = {
        "target_class": "person",
        "min_conf": 0.35,
        "max_count": 3,
        "roi_name": "",
    }

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        roi_name = str(self.params.get("roi_name", "")).strip() or None
        targets = ctx.filter(
            cls=str(self.params.get("target_class", "person")),
            min_conf=float(self.params.get("min_conf", 0.35)),
            in_roi=roi_name,
        )
        max_count = int(self.params.get("max_count", 3))
        triggered = len(targets) >= max_count

        overlays = [
            OverlayBox(
                bbox=d.bbox,
                color="#ef4444" if triggered else "#38bdf8",
                label=f"{d.cls_name} #{d.track_id if d.track_id is not None else '-'}",
            )
            for d in targets
        ]
        return RuleResult(
            triggered=triggered,
            level="alert" if triggered else "ok",
            message=f"數量 {len(targets)} >= 上限 {max_count}" if triggered else f"目前數量: {len(targets)}",
            metrics={"count": len(targets), "limit": max_count},
            overlays=overlays,
        )
