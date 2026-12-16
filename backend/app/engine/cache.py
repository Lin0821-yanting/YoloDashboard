import json
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from app.database import replace_video_events, update_video
from app.rules.base import BaseRule, Detection, FrameContext, RuleResult
from app.rules.loader import RuleRegistry


def write_cache_line(fh, frame_idx: int, timestamp: float, detections: List[Detection]) -> None:
    record = {
        "frame_idx": frame_idx,
        "t": round(float(timestamp), 4),
        "detections": [d.to_dict() for d in detections],
    }
    fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def read_cache_frames(cache_path: str | Path) -> List[Dict[str, Any]]:
    path = Path(cache_path)
    if not path.exists():
        return []
    frames: List[Dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            frames.append(json.loads(line))
    return frames


class EventAccumulator:
    """Merges consecutive triggered frames per rule into event intervals."""

    def __init__(self, max_gap_frames: int = 5) -> None:
        self.max_gap_frames = max_gap_frames
        self._active: Dict[str, Dict[str, Any]] = {}
        self.completed: List[Dict[str, Any]] = []

    def update(
        self,
        frame_idx: int,
        timestamp: float,
        rule_results: List[Dict[str, Any]],
    ) -> List[Dict[str, Any]]:
        newly_closed: List[Dict[str, Any]] = []
        triggered_ids = set()

        for rr in rule_results:
            if not rr.get("triggered"):
                continue
            rid = rr["rule_id"]
            triggered_ids.add(rid)
            cur = self._active.get(rid)
            if cur is None:
                self._active[rid] = {
                    "rule_id": rid,
                    "rule_name": rr.get("rule_name", rid),
                    "level": rr.get("level", "alert"),
                    "start_frame": frame_idx,
                    "end_frame": frame_idx,
                    "start_sec": round(float(timestamp), 3),
                    "end_sec": round(float(timestamp), 3),
                    "message": rr.get("message", ""),
                    "metrics": rr.get("metrics", {}),
                }
            else:
                cur["end_frame"] = frame_idx
                cur["end_sec"] = round(float(timestamp), 3)
                cur["message"] = rr.get("message", cur["message"])
                cur["metrics"] = rr.get("metrics", cur["metrics"])

        for rid in list(self._active.keys()):
            if rid not in triggered_ids:
                ev = self._active[rid]
                if (frame_idx - ev["end_frame"]) > self.max_gap_frames:
                    self.completed.append(ev)
                    newly_closed.append(ev)
                    del self._active[rid]

        return newly_closed

    def flush(self) -> List[Dict[str, Any]]:
        for ev in self._active.values():
            self.completed.append(ev)
        self._active.clear()
        return sorted(self.completed, key=lambda x: x["start_frame"])


def evaluate_rules_on_frame(
    rule_instances: List[Tuple[str, BaseRule]],
    rule_states: Dict[str, Dict[str, Any]],
    frame_idx: int,
    timestamp: float,
    fps: float,
    width: int,
    height: int,
    detections: List[Detection],
    rois: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], bool, str]:
    results: List[Dict[str, Any]] = []
    any_triggered = False
    highest_level = "ok"
    level_rank = {"ok": 0, "warn": 1, "alert": 2}

    for rid, rule in rule_instances:
        state = rule_states.setdefault(rid, {})
        ctx = FrameContext(
            frame_idx=frame_idx,
            timestamp=timestamp,
            fps=fps,
            width=width,
            height=height,
            detections=detections,
            rois=rois,
            state=state,
        )
        try:
            rr = rule.on_frame(ctx)
        except Exception as exc:
            rr = RuleResult(
                triggered=False,
                level="warn",
                message=f"規則執行錯誤: {type(exc).__name__}: {exc}",
            )
        rr_dict = rr.to_dict(rule_id=rid, rule_name=getattr(rule, "name", rid))
        results.append(rr_dict)
        if rr.triggered:
            any_triggered = True
        if level_rank.get(rr.level, 0) > level_rank.get(highest_level, 0):
            highest_level = rr.level

    return results, any_triggered, highest_level


def recompute_video_from_cache(
    video: Dict[str, Any],
    project: Dict[str, Any],
    registry: RuleRegistry,
) -> Dict[str, Any]:
    """Re-evaluate all project rules against cached detections without running YOLO."""
    cache_path = video.get("cache_path")
    if not cache_path or not Path(cache_path).exists():
        return {"video_id": video["id"], "alert_count": video.get("alert_count", 0), "events": []}

    frames = read_cache_frames(cache_path)
    rule_instances = registry.build_rule_instances(project.get("rules", []))
    for _, r in rule_instances:
        r.on_start(video)

    rule_states: Dict[str, Dict[str, Any]] = {}
    acc = EventAccumulator()
    fps = float(video.get("fps") or 30.0)
    width = int(video.get("width") or 0)
    height = int(video.get("height") or 0)
    rois = project.get("rois", [])

    for item in frames:
        detections = [Detection.from_dict(d) for d in item.get("detections", [])]
        rr_list, _, _ = evaluate_rules_on_frame(
            rule_instances=rule_instances,
            rule_states=rule_states,
            frame_idx=int(item["frame_idx"]),
            timestamp=float(item["t"]),
            fps=fps,
            width=width,
            height=height,
            detections=detections,
            rois=rois,
        )
        acc.update(int(item["frame_idx"]), float(item["t"]), rr_list)

    events = acc.flush()
    replace_video_events(video["id"], events)
    update_video(
        video["id"],
        {
            "alert_count": len(events),
            "status": "completed",
            "summary": {
                "event_count": len(events),
                "rules_evaluated": len(rule_instances),
            },
        },
    )
    return {
        "video_id": video["id"],
        "alert_count": len(events),
        "events": events,
    }


def build_video_playback_data(
    video: Dict[str, Any],
    project: Dict[str, Any],
    registry: RuleRegistry,
    offset: int = 0,
    limit: Optional[int] = None,
) -> Dict[str, Any]:
    """Return frame-by-frame detections + rule overlays for HTML5 Canvas Review Queue."""
    cache_path = video.get("cache_path")
    raw_frames = read_cache_frames(cache_path) if cache_path else []
    rule_instances = registry.build_rule_instances(project.get("rules", []))
    for _, r in rule_instances:
        r.on_start(video)

    rule_states: Dict[str, Dict[str, Any]] = {}
    fps = float(video.get("fps") or 30.0)
    width = int(video.get("width") or 0)
    height = int(video.get("height") or 0)
    rois = project.get("rois", [])

    playback_frames: List[Dict[str, Any]] = []
    for item in raw_frames:
        detections = [Detection.from_dict(d) for d in item.get("detections", [])]
        rr_list, triggered, highest_level = evaluate_rules_on_frame(
            rule_instances=rule_instances,
            rule_states=rule_states,
            frame_idx=int(item["frame_idx"]),
            timestamp=float(item["t"]),
            fps=fps,
            width=width,
            height=height,
            detections=detections,
            rois=rois,
        )
        overlays: List[Dict[str, Any]] = []
        for rr in rr_list:
            overlays.extend(rr.get("overlays", []))
        playback_frames.append(
            {
                "frame_idx": int(item["frame_idx"]),
                "t": float(item["t"]),
                "detections": item.get("detections", []),
                "overlays": overlays,
                "triggered": triggered,
                "level": highest_level,
                "rule_results": [
                    {
                        "rule_id": rr["rule_id"],
                        "rule_name": rr["rule_name"],
                        "triggered": rr["triggered"],
                        "level": rr["level"],
                        "message": rr["message"],
                        "metrics": rr["metrics"],
                    }
                    for rr in rr_list
                ],
            }
        )

    start_idx = max(0, int(offset or 0))
    end_idx = (start_idx + max(1, int(limit))) if limit is not None else None
    sliced_frames = playback_frames[start_idx:end_idx]

    return {
        "video_id": video["id"],
        "fps": fps,
        "width": width,
        "height": height,
        "total_frames": int(video.get("total_frames") or len(playback_frames)),
        "offset": start_idx,
        "has_more": end_idx is not None and end_idx < len(playback_frames),
        "rois": rois,
        "frames": sliced_frames,
    }
