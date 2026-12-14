import React, { useEffect, useId, useRef } from "react";
import { ImageDetectionItem } from "../types";

interface DetectionSpotlightOverlayProps {
  width: number;
  height: number;
  selectedDetection: ImageDetectionItem | null;
  hoveredDetection?: ImageDetectionItem | null;
}

export const DetectionSpotlightOverlay: React.FC<DetectionSpotlightOverlayProps> = ({
  width,
  height,
  selectedDetection,
  hoveredDetection = null,
}) => {
  const maskId = useId().replace(/:/g, "_");
  const anchorRef = useRef<HTMLDivElement | null>(null);

  const active = selectedDetection || hoveredDetection;

  useEffect(() => {
    if (selectedDetection && anchorRef.current) {
      anchorRef.current.scrollIntoView({
        behavior: "smooth",
        block: "center",
        inline: "center",
      });
    }
  }, [selectedDetection]);

  if (!active || !width || !height) return null;

  const [x1, y1, x2, y2] = active.bbox;
  const bw = Math.max(4, x2 - x1);
  const bh = Math.max(4, y2 - y1);
  const pad = Math.max(6, Math.min(width, height) * 0.01);
  const strokeW = Math.max(2.5, Math.min(width, height) * 0.005);
  const cornerLen = Math.max(10, Math.min(bw, bh) * 0.25);
  const fontSize = Math.max(13, Math.min(22, Math.round(Math.min(width, height) * 0.024)));
  const isLocked = Boolean(selectedDetection);

  const leftPct = Math.max(0, Math.min(100, (x1 / width) * 100));
  const topPct = Math.max(0, Math.min(100, (y1 / height) * 100));
  const widthPct = Math.max(1, Math.min(100 - leftPct, (bw / width) * 100));
  const heightPct = Math.max(1, Math.min(100 - topPct, (bh / height) * 100));

  const labelText = `#${active.index} ${active.cls_name} ${(active.conf * 100).toFixed(1)}%`;
  const labelW = Math.max(120, labelText.length * fontSize * 0.62 + 16);
  const labelH = fontSize + 10;
  const labelY = y1 - labelH - 4 >= 0 ? y1 - labelH - 4 : Math.min(height - labelH, y2 + 4);
  const labelX = Math.max(2, Math.min(width - labelW - 2, x1));

  const polyPoints =
    active.mask_polygon && active.mask_polygon.length >= 3
      ? active.mask_polygon.map(([px, py]) => `${px},${py}`).join(" ")
      : null;

  return (
    <>
      {/* Scroll target anchor positioned over the selected bounding box */}
      <div
        ref={anchorRef}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
        className="pointer-events-none absolute"
      />

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full"
      >
        <defs>
          <mask id={maskId}>
            <rect x={0} y={0} width={width} height={height} fill="white" />
            <rect
              x={Math.max(0, x1 - pad)}
              y={Math.max(0, y1 - pad)}
              width={bw + pad * 2}
              height={bh + pad * 2}
              rx={6}
              fill="black"
            />
          </mask>
        </defs>

        {/* Spotlight backdrop dimming non-target area when clicked/locked */}
        {isLocked && (
          <rect
            x={0}
            y={0}
            width={width}
            height={height}
            fill="rgba(15, 23, 42, 0.52)"
            mask={`url(#${maskId})`}
          />
        )}

        {/* Segmentation polygon glow when seg mask is available */}
        {polyPoints && (
          <polygon
            points={polyPoints}
            fill="rgba(250, 204, 21, 0.24)"
            stroke="#facc15"
            strokeWidth={strokeW}
            strokeLinejoin="round"
          />
        )}

        {/* Outer bright glow box */}
        <rect
          x={x1}
          y={y1}
          width={bw}
          height={bh}
          fill={isLocked ? "rgba(250, 204, 21, 0.10)" : "rgba(56, 189, 248, 0.12)"}
          stroke={isLocked ? "#facc15" : "#38bdf8"}
          strokeWidth={strokeW * 1.4}
          rx={4}
        />

        {/* High-contrast inner corner brackets */}
        {isLocked && (
          <g stroke="#ef4444" strokeWidth={strokeW * 1.1} strokeLinecap="round" fill="none">
            <path d={`M ${x1} ${y1 + cornerLen} L ${x1} ${y1} L ${x1 + cornerLen} ${y1}`} />
            <path d={`M ${x2 - cornerLen} ${y1} L ${x2} ${y1} L ${x2} ${y1 + cornerLen}`} />
            <path d={`M ${x1} ${y2 - cornerLen} L ${x1} ${y2} L ${x1 + cornerLen} ${y2}`} />
            <path d={`M ${x2 - cornerLen} ${y2} L ${x2} ${y2} L ${x2} ${y2 - cornerLen}`} />
          </g>
        )}

        {/* Label pill */}
        <g>
          <rect
            x={labelX}
            y={labelY}
            width={labelW}
            height={labelH}
            rx={5}
            fill={isLocked ? "#eab308" : "#0284c7"}
          />
          <text
            x={labelX + 8}
            y={labelY + fontSize + 1}
            fill={isLocked ? "#0f172a" : "#ffffff"}
            fontSize={fontSize}
            fontWeight="bold"
            fontFamily="sans-serif"
          >
            {labelText}
          </text>
        </g>
      </svg>
    </>
  );
};
