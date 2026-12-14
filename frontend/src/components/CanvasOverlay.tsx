import React, { useEffect, useRef, useState } from "react";
import { Detection, OverlayItem, RoiItem } from "../types";

interface CanvasOverlayProps {
  width: number;
  height: number;
  detections: Detection[];
  overlays: OverlayItem[];
  rois: RoiItem[];
  showBoxes?: boolean;
  showRois?: boolean;
  showRuleOverlays?: boolean;
  drawMode?: "none" | "polygon" | "line";
  onFinishDraw?: (points: [number, number][]) => void;
}

export const CanvasOverlay: React.FC<CanvasOverlayProps> = ({
  width,
  height,
  detections,
  overlays,
  rois,
  showBoxes = true,
  showRois = true,
  showRuleOverlays = true,
  drawMode = "none",
  onFinishDraw,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draftPoints, setDraftPoints] = useState<[number, number][]>([]);

  useEffect(() => {
    if (drawMode === "none") {
      setDraftPoints([]);
    }
  }, [drawMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = width || 1280;
    const h = height || 720;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;

    ctx.clearRect(0, 0, w, h);

    // 1. ROIs
    if (showRois && rois.length > 0) {
      for (const roi of rois) {
        if (!roi.points || roi.points.length < 2) continue;
        const pts = roi.points.map(([px, py]) => {
          const isNorm = px <= 1.0 && py <= 1.0;
          return [isNorm ? px * w : px, isNorm ? py * h : py] as [number, number];
        });
        const color = roi.color || "#a855f7";
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(pts[i][0], pts[i][1]);
        }
        if (roi.type === "polygon" && pts.length >= 3) {
          ctx.closePath();
          ctx.fillStyle = `${color}28`;
          ctx.fill();
        }
        ctx.stroke();

        // Label
        ctx.font = "bold 14px sans-serif";
        const label = roi.name || roi.id;
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = color;
        ctx.fillRect(pts[0][0], Math.max(0, pts[0][1] - 22), tw + 10, 20);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(label, pts[0][0] + 5, Math.max(15, pts[0][1] - 7));
        ctx.restore();
      }
    }

    // 2. Raw YOLO detections
    if (showBoxes && detections.length > 0) {
      ctx.save();
      ctx.font = "13px monospace";
      for (const d of detections) {
        const [x1, y1, x2, y2] = d.bbox;
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
        ctx.setLineDash([]);

        const lbl = `${d.cls_name} ${(d.conf * 100).toFixed(0)}%${d.track_id != null ? ` #${d.track_id}` : ""}`;
        const tw = ctx.measureText(lbl).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
        ctx.fillRect(x1, Math.max(0, y1 - 18), tw + 8, 17);
        ctx.fillStyle = "#7dd3fc";
        ctx.fillText(lbl, x1 + 4, Math.max(13, y1 - 5));
      }
      ctx.restore();
    }

    // 3. Rule overlays
    if (showRuleOverlays && overlays.length > 0) {
      ctx.save();
      ctx.font = "bold 14px sans-serif";
      for (const ov of overlays) {
        if (ov.kind === "box") {
          const [x1, y1, x2, y2] = ov.bbox;
          ctx.strokeStyle = ov.color || "#ef4444";
          ctx.lineWidth = ov.thickness || 3;
          ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
          if (ov.label) {
            const tw = ctx.measureText(ov.label).width;
            const ly = Math.max(0, y1 - 24);
            ctx.fillStyle = ov.color || "#ef4444";
            ctx.fillRect(x1, ly, tw + 12, 22);
            ctx.fillStyle = "#ffffff";
            ctx.fillText(ov.label, x1 + 6, ly + 16);
          }
        } else if (ov.kind === "line") {
          ctx.strokeStyle = ov.color || "#f59e0b";
          ctx.lineWidth = ov.thickness || 2.5;
          ctx.beginPath();
          ctx.moveTo(ov.p1[0], ov.p1[1]);
          ctx.lineTo(ov.p2[0], ov.p2[1]);
          ctx.stroke();
        } else if (ov.kind === "text") {
          ctx.fillStyle = ov.color || "#ffffff";
          ctx.fillText(ov.text, ov.pos[0], ov.pos[1]);
        }
      }
      ctx.restore();
    }

    // 4. Draft ROI points being drawn
    if (drawMode !== "none" && draftPoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#22d3ee";
      ctx.fillStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.beginPath();
      draftPoints.forEach(([nx, ny], idx) => {
        const px = nx * w;
        const py = ny * h;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      draftPoints.forEach(([nx, ny]) => {
        ctx.beginPath();
        ctx.arc(nx * w, ny * h, 5, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
    }
  }, [width, height, detections, overlays, rois, showBoxes, showRois, showRuleOverlays, drawMode, draftPoints]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (drawMode === "none" || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const next = [...draftPoints, [Number(nx.toFixed(4)), Number(ny.toFixed(4))] as [number, number]];
    if (drawMode === "line" && next.length === 2) {
      setDraftPoints([]);
      onFinishDraw?.(next);
    } else {
      setDraftPoints(next);
    }
  };

  const handleDoubleClick = () => {
    if (drawMode === "polygon" && draftPoints.length >= 3) {
      const finished = [...draftPoints];
      setDraftPoints([]);
      onFinishDraw?.(finished);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      className={`absolute inset-0 h-full w-full ${
        drawMode !== "none" ? "cursor-crosshair pointer-events-auto" : "pointer-events-none"
      }`}
    />
  );
};
