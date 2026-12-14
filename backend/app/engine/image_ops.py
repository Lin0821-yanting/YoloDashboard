import base64
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np

from app.config import BASE_DIR
from app.engine.inference import inference_engine

IMAGE_OPS_CATALOG: List[Dict[str, Any]] = [
    {
        "op": "grayscale",
        "label": "灰階轉換 (Grayscale)",
        "description": "將彩色影像轉為灰階（仍保留 3 通道供 YOLO 推論）",
        "params": {},
    },
    {
        "op": "brightness_contrast",
        "label": "亮度與對比度",
        "description": "線性調整影像對比度 (alpha) 與亮度偏移 (beta)",
        "params": {
            "alpha": {"label": "對比度 (alpha)", "type": "float", "default": 1.2, "min": 0.2, "max": 3.0, "step": 0.1},
            "beta": {"label": "亮度 (beta)", "type": "int", "default": 10, "min": -100, "max": 100, "step": 5},
        },
    },
    {
        "op": "clahe",
        "label": "CLAHE 對比增強",
        "description": "自適應直方圖均衡化，提升暗處或低對比細節",
        "params": {
            "clip_limit": {"label": "對比限制 (clip_limit)", "type": "float", "default": 2.0, "min": 0.5, "max": 8.0, "step": 0.5},
            "tile_size": {"label": "網格大小", "type": "int", "default": 8, "min": 2, "max": 16, "step": 2},
        },
    },
    {
        "op": "gaussian_blur",
        "label": "高斯模糊 (Gaussian Blur)",
        "description": "平滑影像並降低高頻雜訊",
        "params": {
            "kernel_size": {"label": "核大小 (奇數)", "type": "int", "default": 5, "min": 3, "max": 25, "step": 2},
            "sigma": {"label": "Sigma (0為自動)", "type": "float", "default": 0.0, "min": 0.0, "max": 10.0, "step": 0.5},
        },
    },
    {
        "op": "median_blur",
        "label": "中值濾波 (Median Blur)",
        "description": "有效去除椒鹽雜訊同時保留邊緣",
        "params": {
            "kernel_size": {"label": "核大小 (奇數)", "type": "int", "default": 5, "min": 3, "max": 21, "step": 2},
        },
    },
    {
        "op": "sharpen",
        "label": "影像銳化 (Sharpen)",
        "description": "使用 Unsharp Mask 增強邊緣與物體輪廓清晰度",
        "params": {
            "strength": {"label": "銳化強度", "type": "float", "default": 1.5, "min": 0.3, "max": 4.0, "step": 0.1},
        },
    },
    {
        "op": "erode",
        "label": "形態學侵蝕 (Erosion)",
        "description": "收縮亮區或前景物體，消除細小亮點雜訊",
        "params": {
            "kernel_size": {"label": "核大小", "type": "int", "default": 3, "min": 3, "max": 15, "step": 2},
            "iterations": {"label": "迭代次數", "type": "int", "default": 1, "min": 1, "max": 5, "step": 1},
        },
    },
    {
        "op": "dilate",
        "label": "形態學膨脹 (Dilation)",
        "description": "擴張亮區或前景物體，填補斷裂處",
        "params": {
            "kernel_size": {"label": "核大小", "type": "int", "default": 3, "min": 3, "max": 15, "step": 2},
            "iterations": {"label": "迭代次數", "type": "int", "default": 1, "min": 1, "max": 5, "step": 1},
        },
    },
    {
        "op": "morph_open",
        "label": "開運算 (Opening)",
        "description": "先侵蝕後膨脹，去除孤立雜點且維持目標大小",
        "params": {
            "kernel_size": {"label": "核大小", "type": "int", "default": 3, "min": 3, "max": 15, "step": 2},
        },
    },
    {
        "op": "morph_close",
        "label": "閉運算 (Closing)",
        "description": "先膨脹後侵蝕，填補目標內部小孔洞",
        "params": {
            "kernel_size": {"label": "核大小", "type": "int", "default": 3, "min": 3, "max": 15, "step": 2},
        },
    },
    {
        "op": "canny_edge",
        "label": "Canny 邊緣偵測",
        "description": "擷取邊緣輪廓（可選純邊緣或疊加在原圖上）",
        "params": {
            "threshold1": {"label": "低門檻", "type": "int", "default": 50, "min": 10, "max": 200, "step": 10},
            "threshold2": {"label": "高門檻", "type": "int", "default": 150, "min": 50, "max": 400, "step": 10},
            "overlay": {"label": "疊加至原圖", "type": "bool", "default": True},
        },
    },
]

PRESET_MODELS = {
    "families": ["yolo11", "yolov8"],
    "tasks": [
        {"id": "det", "label": "物件偵測 (Detection / det)", "suffix": ""},
        {"id": "seg", "label": "實例分割 (Segmentation / seg)", "suffix": "-seg"},
    ],
    "sizes": [
        {"id": "n", "label": "Nano (n) · 最快輕量"},
        {"id": "s", "label": "Small (s) · 平衡"},
        {"id": "m", "label": "Medium (m) · 高精度"},
        {"id": "l", "label": "Large (l) · 更高精度"},
        {"id": "x", "label": "XLarge (x) · 極致精度"},
    ],
}


def _odd_kernel(val: Any, minimum: int = 3) -> int:
    k = max(minimum, int(val or minimum))
    if k % 2 == 0:
        k += 1
    return k


def apply_image_pipeline(image_bgr: np.ndarray, ops: List[Dict[str, Any]]) -> np.ndarray:
    """Apply an ordered list of OpenCV preprocessing operations to a BGR image."""
    out = image_bgr.copy()
    for item in ops:
        if not item.get("enabled", True):
            continue
        op = item.get("op", "")
        params = item.get("params") or {}

        if op == "grayscale":
            gray = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
            out = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR)

        elif op == "brightness_contrast":
            alpha = float(params.get("alpha", 1.2))
            beta = float(params.get("beta", 10))
            out = cv2.convertScaleAbs(out, alpha=alpha, beta=beta)

        elif op == "clahe":
            clip = max(0.1, float(params.get("clip_limit", 2.0)))
            tile = max(2, int(params.get("tile_size", 8)))
            lab = cv2.cvtColor(out, cv2.COLOR_BGR2LAB)
            l_ch, a_ch, b_ch = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=clip, tileGridSize=(tile, tile))
            l_eq = clahe.apply(l_ch)
            out = cv2.cvtColor(cv2.merge((l_eq, a_ch, b_ch)), cv2.COLOR_LAB2BGR)

        elif op == "gaussian_blur":
            k = _odd_kernel(params.get("kernel_size", 5))
            sigma = float(params.get("sigma", 0.0))
            out = cv2.GaussianBlur(out, (k, k), sigmaX=sigma)

        elif op == "median_blur":
            k = _odd_kernel(params.get("kernel_size", 5))
            out = cv2.medianBlur(out, k)

        elif op == "sharpen":
            strength = float(params.get("strength", 1.5))
            blurred = cv2.GaussianBlur(out, (0, 0), sigmaX=2.0)
            out = cv2.addWeighted(out, 1.0 + strength, blurred, -strength, 0)

        elif op == "erode":
            k = _odd_kernel(params.get("kernel_size", 3))
            iters = max(1, int(params.get("iterations", 1)))
            kernel = np.ones((k, k), np.uint8)
            out = cv2.erode(out, kernel, iterations=iters)

        elif op == "dilate":
            k = _odd_kernel(params.get("kernel_size", 3))
            iters = max(1, int(params.get("iterations", 1)))
            kernel = np.ones((k, k), np.uint8)
            out = cv2.dilate(out, kernel, iterations=iters)

        elif op == "morph_open":
            k = _odd_kernel(params.get("kernel_size", 3))
            kernel = np.ones((k, k), np.uint8)
            out = cv2.morphologyEx(out, cv2.MORPH_OPEN, kernel)

        elif op == "morph_close":
            k = _odd_kernel(params.get("kernel_size", 3))
            kernel = np.ones((k, k), np.uint8)
            out = cv2.morphologyEx(out, cv2.MORPH_CLOSE, kernel)

        elif op == "canny_edge":
            t1 = int(params.get("threshold1", 50))
            t2 = int(params.get("threshold2", 150))
            edges = cv2.Canny(cv2.cvtColor(out, cv2.COLOR_BGR2GRAY), t1, t2)
            if params.get("overlay", True):
                edge_color = np.zeros_like(out)
                edge_color[edges > 0] = (0, 255, 255)
                out = cv2.addWeighted(out, 0.85, edge_color, 0.9, 0)
            else:
                out = cv2.cvtColor(edges, cv2.COLOR_GRAY2BGR)

    return out


def encode_jpeg_b64(image_bgr: np.ndarray, quality: int = 88) -> str:
    ok, buf = cv2.imencode(".jpg", image_bgr, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        return ""
    return base64.b64encode(buf.tobytes()).decode("ascii")


def discover_local_pt_models() -> List[Dict[str, str]]:
    """Find .pt files in common local folders (project root, backend, user home)."""
    search_dirs = [BASE_DIR, BASE_DIR / "backend", Path.home()]
    seen = set()
    found: List[Dict[str, str]] = []
    for d in search_dirs:
        if not d.exists() or not d.is_dir():
            continue
        for pt in sorted(d.glob("*.pt")):
            resolved = str(pt.resolve())
            if resolved in seen:
                continue
            seen.add(resolved)
            found.append({"name": pt.name, "path": resolved})
    return found


def resolve_model_identifier(model_name_or_path: str) -> str:
    """Resolve preset model filenames against local cache if available, else pass Ultralytics name."""
    raw = model_name_or_path.strip()
    p = Path(raw)
    if p.exists():
        return str(p)
    # Check home / project root for downloaded weights
    for candidate in (BASE_DIR / raw, BASE_DIR / "backend" / raw, Path.home() / raw):
        if candidate.exists():
            return str(candidate)
    return raw


def extract_detections_from_result(
    results: Any,
    model: Any,
    fallback_bgr: np.ndarray,
    model_name: str,
) -> Tuple[np.ndarray, List[Dict[str, Any]], Dict[str, int], str]:
    """Extract boxes, class counts, and simplified segmentation polygons from Ultralytics results."""
    detections: List[Dict[str, Any]] = []
    class_counts: Dict[str, int] = {}
    task_detected = "seg" if "-seg" in model_name.lower() else "det"
    annotated_bgr = fallback_bgr.copy()

    if not results:
        return annotated_bgr, detections, class_counts, task_detected

    res = results[0]
    annotated_bgr = res.plot()
    names = getattr(res, "names", {}) or getattr(model, "names", {}) or {}
    boxes = getattr(res, "boxes", None)
    masks = getattr(res, "masks", None)
    if masks is not None:
        task_detected = "seg"

    if boxes is not None and len(boxes) > 0:
        xyxy_list = boxes.xyxy.cpu().tolist()
        conf_list = boxes.conf.cpu().tolist()
        cls_list = boxes.cls.cpu().tolist()
        mask_polys = masks.xy if masks is not None and getattr(masks, "xy", None) is not None else None

        for i in range(len(xyxy_list)):
            cid = int(cls_list[i])
            cname = str(names.get(cid, cid)) if isinstance(names, dict) else str(cid)
            class_counts[cname] = class_counts.get(cname, 0) + 1
            item: Dict[str, Any] = {
                "index": i + 1,
                "cls_id": cid,
                "cls_name": cname,
                "conf": round(float(conf_list[i]), 4),
                "bbox": [round(float(v), 1) for v in xyxy_list[i]],
                "has_mask": False,
                "mask_area_px": None,
                "mask_polygon": None,
            }
            if mask_polys is not None and i < len(mask_polys):
                poly = mask_polys[i]
                if len(poly) >= 3:
                    poly_f32 = poly.astype(np.float32)
                    item["has_mask"] = True
                    item["mask_area_px"] = round(float(cv2.contourArea(poly_f32)), 1)
                    if len(poly_f32) > 80:
                        eps = 0.005 * cv2.arcLength(poly_f32, True)
                        poly_f32 = cv2.approxPolyDP(poly_f32, eps, True).reshape(-1, 2)
                    item["mask_polygon"] = [
                        [round(float(pt[0]), 1), round(float(pt[1]), 1)] for pt in poly_f32
                    ]
            detections.append(item)

    return annotated_bgr, detections, class_counts, task_detected


def run_image_inference(
    model_name_or_path: str,
    image_bgr: np.ndarray,
    ops: List[Dict[str, Any]],
    conf: float = 0.25,
    iou: float = 0.45,
    imgsz: int = 640,
) -> Dict[str, Any]:
    t0 = time.perf_counter()
    processed_bgr = apply_image_pipeline(image_bgr, ops)
    t_proc = (time.perf_counter() - t0) * 1000.0

    resolved_model = resolve_model_identifier(model_name_or_path)
    model = inference_engine.get_model(resolved_model)

    t1 = time.perf_counter()
    results = model.predict(
        processed_bgr,
        conf=conf,
        iou=iou,
        imgsz=imgsz,
        verbose=False,
    )
    t_infer = (time.perf_counter() - t1) * 1000.0

    h, w = processed_bgr.shape[:2]
    annotated_bgr, detections, class_counts, task_detected = extract_detections_from_result(
        results, model, processed_bgr, model_name_or_path
    )

    return {
        "model_used": model_name_or_path,
        "task": task_detected,
        "width": w,
        "height": h,
        "preprocess_ms": round(t_proc, 1),
        "inference_ms": round(t_infer, 1),
        "detection_count": len(detections),
        "class_counts": class_counts,
        "detections": detections,
        "preprocessed_jpeg_b64": encode_jpeg_b64(processed_bgr),
        "annotated_jpeg_b64": encode_jpeg_b64(annotated_bgr),
    }
