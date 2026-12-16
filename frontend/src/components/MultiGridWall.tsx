import React, { useState } from "react";
import { Download, Play } from "lucide-react";
import { api } from "../api/client";
import { VideoRecord } from "../types";

interface MultiGridWallProps {
  videos: VideoRecord[];
  onlyAlerts: boolean;
  onSelectVideo: (videoId: string) => void;
}

export const MultiGridWall: React.FC<MultiGridWallProps> = ({
  videos,
  onlyAlerts,
  onSelectVideo,
}) => {
  const [gridLayout, setGridLayout] = useState<"wall" | "2x2" | "3x3">("wall");
  const [syncRatio, setSyncRatio] = useState<number>(0);
  const [hoverScrub, setHoverScrub] = useState<{ videoId: string; ratio: number } | null>(null);

  if (videos.length === 0) {
    return (
      <div className="studio-panel flex h-64 items-center justify-center border-dashed text-sm text-zinc-500">
        {onlyAlerts ? "此批次沒有異常觸發影片" : "此批次尚無影片紀錄"}
      </div>
    );
  }

  const displayedVideos =
    gridLayout === "2x2" ? videos.slice(0, 4) : gridLayout === "3x3" ? videos.slice(0, 9) : videos;

  const gridClass =
    gridLayout === "2x2"
      ? "grid-cols-2"
      : gridLayout === "3x3"
      ? "grid-cols-3"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-hidden">
      {/* Multi-Grid Layout & Synchronized Scrub Bar (WBS-B4) */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-600">多宮格檢視</span>
          <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5">
            {[
              { id: "wall", label: "4欄封面牆 (Hover Scrub)" },
              { id: "2x2", label: "2×2 同步檢閱" },
              { id: "3x3", label: "3×3 同步檢閱" },
            ].map((m) => (
              <button
                key={m.id}
                onClick={() => setGridLayout(m.id as "wall" | "2x2" | "3x3")}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                  gridLayout === m.id ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {gridLayout !== "wall" ? (
          <div className="flex flex-1 items-center gap-2.5 max-w-md">
            <span className="shrink-0 text-[11px] font-medium text-zinc-500">
              同步進度 ({Math.round(syncRatio * 100)}%)
            </span>
            <input
              type="range"
              min="0"
              max="1"
              step="0.02"
              value={syncRatio}
              onChange={(e) => setSyncRatio(parseFloat(e.target.value))}
              className="w-full accent-indigo-600"
            />
          </div>
        ) : (
          <span className="text-[11px] text-zinc-400">
            提示：滑鼠移過卡片可即時預覽不同時間點畫面 (Hover Scrub)
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto pr-0.5">
        <div className={`grid gap-4 ${gridClass}`}>
          {displayedVideos.map((v) => {
            const hasAlert = v.alert_count > 0;
            const totalF = Math.max(1, v.total_frames || 1);
            const isHovered = hoverScrub?.videoId === v.id;
            const ratio = gridLayout !== "wall" ? syncRatio : isHovered ? hoverScrub.ratio : 0;
            const frameIdx = Math.min(totalF - 1, Math.max(0, Math.round(ratio * (totalF - 1))));
            const imgUrl =
              gridLayout !== "wall" || isHovered
                ? api.videoFrameUrl(v.id, frameIdx)
                : api.videoThumbnailUrl(v.id);

            return (
              <div
                key={v.id}
                onClick={() => onSelectVideo(v.id)}
                className="group studio-panel cursor-pointer overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-studio-hover"
              >
                <div
                  onMouseMove={(e) => {
                    if (gridLayout !== "wall") return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const quantized = Math.round(r * 16) / 16;
                    setHoverScrub({ videoId: v.id, ratio: quantized });
                  }}
                  onMouseLeave={() => {
                    if (isHovered) setHoverScrub(null);
                  }}
                  className="relative aspect-video bg-[#0B0F17]"
                >
                  <img
                    src={imgUrl}
                    alt={v.filename}
                    className="h-full w-full object-cover opacity-95 transition group-hover:opacity-100"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = "none";
                    }}
                  />
                  {/* Hover Scrub indicator bar */}
                  {(isHovered || gridLayout !== "wall") && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-black/40">
                      <div
                        style={{ width: `${ratio * 100}%` }}
                        className="h-full bg-indigo-400"
                      />
                    </div>
                  )}
                  <div className="absolute right-2.5 top-2.5">
                    {hasAlert ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900/80 px-2.5 py-0.5 text-[11px] font-semibold text-white backdrop-blur-md">
                        <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                        <span>異常 {v.alert_count}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-zinc-900/75 px-2.5 py-0.5 text-[11px] font-semibold text-zinc-100 backdrop-blur-md">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        <span>正常</span>
                      </span>
                    )}
                  </div>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 transition group-hover:opacity-100">
                    <span className="flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-zinc-900 shadow-lg">
                      <Play className="h-3.5 w-3.5 text-indigo-600" />
                      <span>進入檢閱</span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-zinc-900">{v.filename}</div>
                    <div className="mt-0.5 font-mono text-[10px] tabular-nums text-zinc-400">
                      {v.total_frames} 幀 · {v.fps.toFixed(1)} FPS
                    </div>
                  </div>
                  <a
                    href={api.exportAnnotatedVideoUrl(v.id)}
                    onClick={(e) => e.stopPropagation()}
                    title="匯出含偵測框與 ROI 標註的 MP4"
                    className="shrink-0 rounded-full border border-zinc-200 bg-white p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-indigo-600"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
