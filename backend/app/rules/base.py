from dataclasses import asdict, dataclass, field
import math
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple, Union


@dataclass
class Detection:
    cls_id: int
    cls_name: str
    conf: float
    bbox: Tuple[float, float, float, float]  # (x1, y1, x2, y2)
    track_id: Optional[int] = None

    @property
    def x1(self) -> float:
        return self.bbox[0]

    @property
    def y1(self) -> float:
        return self.bbox[1]

    @property
    def x2(self) -> float:
        return self.bbox[2]

    @property
    def y2(self) -> float:
        return self.bbox[3]

    @property
    def width(self) -> float:
        return max(0.0, self.bbox[2] - self.bbox[0])

    @property
    def height(self) -> float:
        return max(0.0, self.bbox[3] - self.bbox[1])

    @property
    def area(self) -> float:
        return self.width * self.height

    @property
    def center(self) -> Tuple[float, float]:
        return ((self.bbox[0] + self.bbox[2]) / 2.0, (self.bbox[1] + self.bbox[3]) / 2.0)

    @property
    def bottom_center(self) -> Tuple[float, float]:
        return ((self.bbox[0] + self.bbox[2]) / 2.0, self.bbox[3])

    def to_dict(self) -> Dict[str, Any]:
        return {
            "cls_id": self.cls_id,
            "cls_name": self.cls_name,
            "conf": round(float(self.conf), 4),
            "bbox": [round(float(v), 2) for v in self.bbox],
            "track_id": self.track_id,
        }

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "Detection":
        bbox_raw = data["bbox"]
        return cls(
            cls_id=int(data["cls_id"]),
            cls_name=str(data["cls_name"]),
            conf=float(data["conf"]),
            bbox=(float(bbox_raw[0]), float(bbox_raw[1]), float(bbox_raw[2]), float(bbox_raw[3])),
            track_id=int(data["track_id"]) if data.get("track_id") is not None else None,
        )


@dataclass
class OverlayBox:
    bbox: Tuple[float, float, float, float]
    color: str = "#ef4444"
    label: str = ""
    thickness: int = 2
    kind: str = "box"

    def to_dict(self) -> Dict[str, Any]:
        return {
            "kind": "box",
            "bbox": [round(float(v), 2) for v in self.bbox],
            "color": self.color,
            "label": self.label,
            "thickness": self.thickness,
        }


@dataclass
class OverlayLine:
    p1: Tuple[float, float]
    p2: Tuple[float, float]
    color: str = "#f59e0b"
    label: str = ""
    thickness: int = 2
    kind: str = "line"

    def to_dict(self) -> Dict[str, Any]:
        return {
            "kind": "line",
            "p1": [round(float(self.p1[0]), 2), round(float(self.p1[1]), 2)],
            "p2": [round(float(self.p2[0]), 2), round(float(self.p2[1]), 2)],
            "color": self.color,
            "label": self.label,
            "thickness": self.thickness,
        }


@dataclass
class OverlayText:
    pos: Tuple[float, float]
    text: str
    color: str = "#ffffff"
    kind: str = "text"

    def to_dict(self) -> Dict[str, Any]:
        return {
            "kind": "text",
            "pos": [round(float(self.pos[0]), 2), round(float(self.pos[1]), 2)],
            "text": self.text,
            "color": self.color,
        }


OverlayItem = Union[OverlayBox, OverlayLine, OverlayText]


@dataclass
class RuleResult:
    triggered: bool
    level: Literal["ok", "warn", "alert"] = "ok"
    message: str = ""
    metrics: Dict[str, Any] = field(default_factory=dict)
    overlays: List[OverlayItem] = field(default_factory=list)

    def to_dict(self, rule_id: str = "", rule_name: str = "") -> Dict[str, Any]:
        return {
            "rule_id": rule_id,
            "rule_name": rule_name,
            "triggered": bool(self.triggered),
            "level": self.level,
            "message": self.message,
            "metrics": self.metrics,
            "overlays": [o.to_dict() for o in self.overlays],
        }


def _point_in_polygon(px: float, py: float, polygon: Sequence[Tuple[float, float]]) -> bool:
    if len(polygon) < 3:
        return False
    inside = False
    n = len(polygon)
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        intersect = ((yi > py) != (yj > py)) and (
            px < (xj - xi) * (py - yi) / ((yj - yi) if (yj - yi) != 0 else 1e-9) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside


def _segments_intersect(
    a1: Tuple[float, float],
    a2: Tuple[float, float],
    b1: Tuple[float, float],
    b2: Tuple[float, float],
) -> bool:
    def ccw(p1: Tuple[float, float], p2: Tuple[float, float], p3: Tuple[float, float]) -> float:
        return (p3[1] - p1[1]) * (p2[0] - p1[0]) - (p2[1] - p1[1]) * (p3[0] - p1[0])

    d1 = ccw(b1, b2, a1)
    d2 = ccw(b1, b2, a2)
    d3 = ccw(a1, a2, b1)
    d4 = ccw(a1, a2, b2)
    return ((d1 > 0 and d2 < 0) or (d1 < 0 and d2 > 0)) and (
        (d3 > 0 and d4 < 0) or (d3 < 0 and d4 > 0)
    )


def _cross_side(p: Tuple[float, float], l1: Tuple[float, float], l2: Tuple[float, float]) -> float:
    return (l2[0] - l1[0]) * (p[1] - l1[1]) - (l2[1] - l1[1]) * (p[0] - l1[0])


class FrameContext:
    """Context passed into BaseRule.on_frame() for each processed video frame."""

    def __init__(
        self,
        frame_idx: int,
        timestamp: float,
        fps: float,
        width: int,
        height: int,
        detections: List[Detection],
        rois: Optional[List[Dict[str, Any]]] = None,
        state: Optional[Dict[str, Any]] = None,
    ) -> None:
        self.frame_idx = frame_idx
        self.timestamp = timestamp
        self.fps = fps if fps > 0 else 30.0
        self.width = width
        self.height = height
        self.detections = detections
        self.rois = rois or []
        self.state: Dict[str, Any] = state if state is not None else {}
        self._timers: Dict[str, float] = self.state.setdefault("_timers", {})
        self._prev_centers: Dict[str, Tuple[float, float]] = self.state.setdefault("_prev_centers", {})

    def _resolve_points(self, raw_points: Sequence[Sequence[float]]) -> List[Tuple[float, float]]:
        """Convert normalized [0..1] coordinates or pixel coordinates into pixel tuples."""
        pts: List[Tuple[float, float]] = []
        if not raw_points:
            return pts
        is_normalized = all(0.0 <= float(p[0]) <= 1.0 and 0.0 <= float(p[1]) <= 1.0 for p in raw_points)
        if is_normalized and self.width > 0 and self.height > 0:
            for p in raw_points:
                pts.append((float(p[0]) * self.width, float(p[1]) * self.height))
        else:
            for p in raw_points:
                pts.append((float(p[0]), float(p[1])))
        return pts

    def get_roi(self, roi_name_or_id: str) -> Optional[Dict[str, Any]]:
        for r in self.rois:
            if r.get("id") == roi_name_or_id or r.get("name") == roi_name_or_id:
                return r
        return None

    def get_roi_points(self, roi_name_or_id: str) -> List[Tuple[float, float]]:
        roi = self.get_roi(roi_name_or_id)
        if not roi:
            return []
        return self._resolve_points(roi.get("points", []))

    def in_roi(self, det: Detection, roi_name_or_id: str, anchor: str = "center") -> bool:
        pts = self.get_roi_points(roi_name_or_id)
        if len(pts) < 3:
            return False
        pt = det.bottom_center if anchor == "bottom" else det.center
        return _point_in_polygon(pt[0], pt[1], pts)

    def filter(
        self,
        cls: Optional[Union[str, Sequence[str]]] = None,
        min_conf: float = 0.0,
        min_area: float = 0.0,
        max_area: Optional[float] = None,
        in_roi: Optional[str] = None,
        anchor: str = "center",
    ) -> List[Detection]:
        allowed: Optional[set[str]] = None
        if isinstance(cls, str) and cls.strip():
            allowed = {c.strip().lower() for c in cls.split(",") if c.strip()}
        elif isinstance(cls, (list, tuple, set)):
            allowed = {str(c).strip().lower() for c in cls if str(c).strip()}

        out: List[Detection] = []
        for d in self.detections:
            if allowed is not None and d.cls_name.lower() not in allowed:
                continue
            if d.conf < min_conf:
                continue
            if d.area < min_area:
                continue
            if max_area is not None and d.area > max_area:
                continue
            if in_roi and not self.in_roi(d, in_roi, anchor=anchor):
                continue
            out.append(d)
        return out

    @staticmethod
    def iou(a: Detection, b: Detection) -> float:
        ix1 = max(a.x1, b.x1)
        iy1 = max(a.y1, b.y1)
        ix2 = min(a.x2, b.x2)
        iy2 = min(a.y2, b.y2)
        iw = max(0.0, ix2 - ix1)
        ih = max(0.0, iy2 - iy1)
        inter = iw * ih
        if inter <= 0.0:
            return 0.0
        union = a.area + b.area - inter
        return inter / union if union > 0.0 else 0.0

    @staticmethod
    def contains_or_iou(outer: Detection, inner: Detection, iou_threshold: float = 0.1) -> bool:
        if FrameContext.iou(outer, inner) >= iou_threshold:
            return True
        cx, cy = inner.center
        if outer.x1 <= cx <= outer.x2 and outer.y1 <= cy <= outer.y2:
            return True
        ix1 = max(outer.x1, inner.x1)
        iy1 = max(outer.y1, inner.y1)
        ix2 = min(outer.x2, inner.x2)
        iy2 = min(outer.y2, inner.y2)
        inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
        if inner.area > 0 and (inter / inner.area) >= 0.5:
            return True
        return False

    @staticmethod
    def distance(a: Detection, b: Detection) -> float:
        ax, ay = a.center
        bx, by = b.center
        return math.hypot(ax - bx, ay - by)

    def timer(self, key: str, active: bool) -> float:
        """Accumulate elapsed seconds while active=True; reset to 0 when active=False."""
        dt = 1.0 / self.fps
        if active:
            self._timers[key] = self._timers.get(key, 0.0) + dt
        else:
            self._timers[key] = 0.0
        return self._timers[key]

    def check_line_cross(
        self,
        det: Detection,
        line_id: str,
        anchor: str = "center",
    ) -> Optional[Literal["A_to_B", "B_to_A"]]:
        """Detect whether a tracked object crossed a named line ROI between prev frame and current frame."""
        if det.track_id is None:
            return None
        pts = self.get_roi_points(line_id)
        if len(pts) < 2:
            return None
        l1, l2 = pts[0], pts[1]
        cur = det.bottom_center if anchor == "bottom" else det.center
        cache_key = f"{line_id}:{det.track_id}"
        prev = self._prev_centers.get(cache_key)
        self._prev_centers[cache_key] = cur
        if prev is None:
            return None
        if _segments_intersect(prev, cur, l1, l2):
            prev_side = _cross_side(prev, l1, l2)
            return "A_to_B" if prev_side >= 0 else "B_to_A"
        return None


class BaseRule:
    """Base class for all built-in and custom Python YOLO evaluation rules."""

    rule_id: str = ""
    name: str = "UnnamedRule"
    description: str = ""
    params: Dict[str, Any] = {}

    def __init__(self, params: Optional[Dict[str, Any]] = None) -> None:
        base_params = dict(getattr(self.__class__, "params", {}) or {})
        if params:
            base_params.update(params)
        self.params = base_params

    def update_params(self, params: Dict[str, Any]) -> None:
        for k, v in params.items():
            if k in self.params:
                self.params[k] = v
            else:
                self.params[k] = v

    def on_start(self, video_meta: Dict[str, Any]) -> None:
        pass

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        raise NotImplementedError
