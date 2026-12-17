import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns,
  Crosshair,
  Download,
  Film,
  LayoutGrid,
  Pause,
  Play,
  Scan,
  Search,
  Sparkles,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { api } from "../api/client";
import {
  ImageDetectionItem,
  ImagePredictResponse,
  QuickVideoFramePayload,
  QuickVideoFrameRecord,
  QuickVideoSummary,
} from "../types";
import { DetectionSpotlightOverlay } from "./DetectionSpotlightOverlay";
import { ViewfinderReticles } from "./ViewfinderReticles";

export type ImageMediaTab = "images" | "video";
export type ImageViewMode = "annotated" | "preprocessed" | "compare" | "grid";

export interface ImageQueueItem {
  id: string;
  file: File;
  previewUrl: string;
  status: "idle" | "running" | "done" | "error";
  preprocessedB64?: string;
  result?: ImagePredictResponse;
  error?: string;
}

export function formatVideoDuration(sec?: number | null): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) return "--:--";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

interface ImageOutputStageProps {
  mediaTab: ImageMediaTab;
  viewMode: ImageViewMode;
  onChangeViewMode: (m: ImageViewMode) => void;
  gridLayer: "annotated" | "preprocessed" | "original";
  onChangeGridLayer: (l: "annotated" | "preprocessed" | "original") => void;
  gridClassFilter: string | null;
  onChangeGridClassFilter: (cls: string | null) => void;
  imageQueue: ImageQueueItem[];
  activeImage: ImageQueueItem | null;
  activeImageIndex: number;
  onSelectImageId: (id: string) => void;
  batchSummary: {
    completedCount: number;
    totalCount: number;
    totalDetections: number;
    classTotals: Record<string, number>;
    classImageCounts: Record<string, number>;
  };
  videoPreviewUrl: string;
  videoSessionId: string | null;
  videoState: "idle" | "starting" | "running" | "paused" | "completed" | "stopped" | "failed";
  videoFrame: QuickVideoFramePayload | null;
  videoSummary: QuickVideoSummary | null;
  isVideoBusy: boolean;
  isVideoReplayReady: boolean;
  activeReplayFrame: QuickVideoFrameRecord | null;
  replayIdx: number;
  replayPlaying: boolean;
  replaySpeed: number;
  onSetReplayIdx: (idx: number) => void;
  onToggleReplayPlay: () => void;
  onSetReplaySpeed: (r: number) => void;
  onSendVideoCmd: (cmd: Record<string, unknown>) => void;
  currentSummary: ImagePredictResponse | QuickVideoFramePayload | QuickVideoFrameRecord | null;
  task: "det" | "seg";
  statusNotice: string;
  errorMsg: string;
  selectedDetIndex: number | null;
  hoveredDetIndex: number | null;
  selectedDetection: ImageDetectionItem | null;
  hoveredDetection: ImageDetectionItem | null;
  filteredDetections: ImageDetectionItem[];
  detSearchText: string;
  onChangeDetSearchText: (s: string) => void;
  onSelectDetIndex: (idx: number | null) => void;
  onHoverDetIndex: (idx: number | null) => void;
  zoomFocus: boolean;
  onToggleZoomFocus: () => void;
  zoomTransformStyle: React.CSSProperties;
  onDownloadResult: () => void;
}

export const ImageOutputStage: React.FC<ImageOutputStageProps> = ({
  mediaTab,
  viewMode,
  onChangeViewMode,
  gridLayer,
  onChangeGridLayer,
  gridClassFilter,
  onChangeGridClassFilter,
  imageQueue,
  activeImage,
  activeImageIndex,
  onSelectImageId,
  batchSummary,
  videoPreviewUrl,
  videoSessionId,
  videoState,
  videoFrame,
  videoSummary,
  isVideoBusy,
  isVideoReplayReady,
  activeReplayFrame,
  replayIdx,
  replayPlaying,
  replaySpeed,
  onSetReplayIdx,
  onToggleReplayPlay,
  onSetReplaySpeed,
  onSendVideoCmd,
  currentSummary,
  task,
  statusNotice,
  errorMsg,
  selectedDetIndex,
  selectedDetection,
  hoveredDetection,
  filteredDetections,
  detSearchText,
  onChangeDetSearchText,
  onSelectDetIndex,
  onHoverDetIndex,
  zoomFocus,
  onToggleZoomFocus,
  zoomTransformStyle,
  onDownloadResult,
}) => {
  return (
    <section className="col-span-5 flex flex-col gap-2.5 overflow-hidden" translate="no">
      {/* Top Output View Switcher & Download Ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/75 bg-white/95 px-3 py-2 shadow-sm">
        <div className="inline-flex rounded-full border border-zinc-200/80 bg-zinc-100/80 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => onChangeViewMode("annotated")}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              viewMode === "annotated"
                ? "bg-white text-zinc-900 shadow-xs"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Scan className="h-3.5 w-3.5 text-indigo-600" />
            <span>辨識結果</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode("preprocessed")}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              viewMode === "preprocessed"
                ? "bg-white text-zinc-900 shadow-xs"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Wand2 className="h-3.5 w-3.5 text-indigo-600" />
            <span>前處理</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode("compare")}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
              viewMode === "compare"
                ? "bg-white text-zinc-900 shadow-xs"
                : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            <Columns className="h-3.5 w-3.5 text-indigo-600" />
            <span>三圖對比</span>
          </button>
          {mediaTab === "images" && imageQueue.length > 1 && (
            <button
              type="button"
              onClick={() => onChangeViewMode("grid")}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                viewMode === "grid"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-indigo-600" />
              <span>多圖總覽 ({imageQueue.length})</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          {selectedDetection && (
            <>
              <button
                type="button"
                onClick={onToggleZoomFocus}
                className={`flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition ${
                  zoomFocus
                    ? "border-amber-400 bg-amber-100 text-amber-800"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <ZoomIn className="h-3 w-3" />
                <span>特寫</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectDetIndex(null)}
                className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-medium text-zinc-600 hover:bg-zinc-100"
              >
                取消定位
              </button>
            </>
          )}

          {currentSummary && (
            <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
              {currentSummary.task?.toUpperCase() || task.toUpperCase()} ·{" "}
              {mediaTab === "video"
                ? `${videoFrame?.actual_fps ?? "-"} FPS`
                : `${currentSummary.inference_ms ?? "-"} ms`}
            </span>
          )}

          {mediaTab === "images" && imageQueue.length > 1 && viewMode !== "grid" && (
            <div className="flex items-center rounded-full border border-zinc-200 bg-zinc-50">
              <button
                type="button"
                onClick={() => {
                  const prevIdx =
                    (activeImageIndex - 1 + imageQueue.length) % imageQueue.length;
                  onSelectImageId(imageQueue[prevIdx].id);
                }}
                className="p-1 text-zinc-600 hover:text-indigo-600"
                title="上一張"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-mono font-semibold text-zinc-700">
                {activeImageIndex + 1}/{imageQueue.length}
              </span>
              <button
                type="button"
                onClick={() => {
                  const nextIdx = (activeImageIndex + 1) % imageQueue.length;
                  onSelectImageId(imageQueue[nextIdx].id);
                }}
                className="p-1 text-zinc-600 hover:text-indigo-600"
                title="下一張"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {((mediaTab === "images" && activeImage?.result?.annotated_jpeg_b64) ||
            (mediaTab === "video" && videoSummary?.video_ready)) && (
            <button
              type="button"
              onClick={onDownloadResult}
              className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Download className="h-3 w-3" />
              <span>{mediaTab === "video" ? "下載完整影片" : "下載"}</span>
            </button>
          )}
        </div>
      </div>

      {statusNotice && !errorMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
          ✓ {statusNotice}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Visual Output Canvas */}
      <div className="studio-panel flex flex-1 flex-col overflow-auto p-3">
        {mediaTab === "images" ? (
          imageQueue.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-zinc-400">
              <Sparkles className="mx-auto mb-2 h-8 w-8 text-zinc-300" />
              <span>請在中央「步驟 1」上傳圖片，並從左側拖入前處理濾鏡或選擇模型後按右上「開始 YOLO 辨識」</span>
            </div>
          ) : viewMode === "grid" ? (
            <div className="flex flex-1 flex-col gap-3 overflow-hidden">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="font-bold text-zinc-800">多圖總覽 ({imageQueue.length} 張)</span>
                    <span className="ml-2 text-zinc-500">
                      {batchSummary.completedCount > 0
                        ? `共偵測 ${batchSummary.totalDetections} 個物件`
                        : "尚未執行辨識"}
                    </span>
                  </div>

                  <div className="inline-flex rounded-full border border-zinc-200 bg-white p-0.5 text-[11px]">
                    {[
                      { id: "annotated", label: "辨識結果" },
                      { id: "preprocessed", label: "前處理" },
                      { id: "original", label: "原圖" },
                    ].map((layer) => (
                      <button
                        key={layer.id}
                        type="button"
                        onClick={() =>
                          onChangeGridLayer(layer.id as "annotated" | "preprocessed" | "original")
                        }
                        className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                          gridLayer === layer.id
                            ? "bg-zinc-900 text-white"
                            : "text-zinc-600 hover:bg-zinc-100"
                        }`}
                      >
                        {layer.label}
                      </button>
                    ))}
                  </div>
                </div>

                {batchSummary.completedCount > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-zinc-200/80 pt-2">
                    <button
                      type="button"
                      onClick={() => onChangeGridClassFilter(null)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        gridClassFilter === null
                          ? "bg-zinc-900 text-white"
                          : "border border-zinc-200 bg-white text-zinc-600"
                      }`}
                    >
                      全部 ({batchSummary.totalDetections})
                    </button>
                    {Object.entries(batchSummary.classTotals)
                      .sort((a, b) => b[1] - a[1])
                      .map(([cls, cnt]) => (
                        <button
                          key={cls}
                          type="button"
                          onClick={() =>
                            onChangeGridClassFilter(gridClassFilter === cls ? null : cls)
                          }
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            gridClassFilter === cls
                              ? "bg-indigo-600 text-white"
                              : "border border-indigo-200 bg-indigo-50 text-indigo-700"
                          }`}
                        >
                          {cls}×{cnt}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="grid flex-1 grid-cols-2 gap-2.5 overflow-y-auto pr-0.5">
                {imageQueue
                  .filter((item) =>
                    gridClassFilter
                      ? (item.result?.class_counts?.[gridClassFilter] || 0) > 0
                      : true
                  )
                  .map((item) => {
                    let thumb = item.previewUrl;
                    if (gridLayer === "annotated") {
                      thumb = item.result?.annotated_jpeg_b64
                        ? `data:image/jpeg;base64,${item.result.annotated_jpeg_b64}`
                        : item.preprocessedB64
                        ? `data:image/jpeg;base64,${item.preprocessedB64}`
                        : item.previewUrl;
                    } else if (gridLayer === "preprocessed") {
                      thumb = item.preprocessedB64
                        ? `data:image/jpeg;base64,${item.preprocessedB64}`
                        : item.previewUrl;
                    }
                    const isActive = activeImage?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          onSelectImageId(item.id);
                          onChangeViewMode(
                            gridLayer === "preprocessed" && !item.result
                              ? "preprocessed"
                              : "annotated"
                          );
                        }}
                        className={`cursor-pointer overflow-hidden rounded-xl border bg-zinc-50 transition hover:shadow-md ${
                          isActive ? "border-indigo-500 ring-2 ring-indigo-200" : "border-zinc-200"
                        }`}
                      >
                        <div className="relative aspect-video bg-[#0B0F17]">
                          <img src={thumb} alt={item.file.name} className="h-full w-full object-contain" />
                          {item.status === "done" && item.result && (
                            <span className="absolute right-1.5 top-1.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                              {item.result.detection_count} 物件
                            </span>
                          )}
                        </div>
                        <div className="p-2">
                          <div className="truncate text-[11px] font-semibold text-zinc-800">
                            {item.file.name}
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : !activeImage ? null : viewMode === "compare" ? (
            <div className="grid w-full grid-cols-1 gap-2.5 overflow-y-auto">
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2">
                <div className="mb-1 text-[11px] font-semibold text-zinc-600">
                  原始圖片 · {activeImage.file.name}
                </div>
                <img src={activeImage.previewUrl} alt="Original" className="mx-auto max-h-48 rounded object-contain" />
              </div>
              {activeImage.preprocessedB64 && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-zinc-600">前處理後影像</div>
                  <img
                    src={`data:image/jpeg;base64,${activeImage.preprocessedB64}`}
                    alt="Preprocessed"
                    className="mx-auto max-h-48 rounded object-contain"
                  />
                </div>
              )}
              {activeImage.result?.annotated_jpeg_b64 && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-indigo-700">
                    YOLO {activeImage.result.task.toUpperCase()} 辨識結果
                  </div>
                  <div className="flex justify-center overflow-hidden rounded">
                    <div className="relative inline-block" style={zoomTransformStyle}>
                      <img
                        src={`data:image/jpeg;base64,${activeImage.result.annotated_jpeg_b64}`}
                        alt="Annotated"
                        className="block max-h-52 w-auto rounded object-contain"
                      />
                      <DetectionSpotlightOverlay
                        width={activeImage.result.width}
                        height={activeImage.result.height}
                        selectedDetection={selectedDetection}
                        hoveredDetection={hoveredDetection}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : viewMode === "preprocessed" && activeImage.preprocessedB64 ? (
            <div className="studio-stage flex flex-1 items-center justify-center">
              <ViewfinderReticles label="PREPROCESS OPTICAL" />
              <div className="relative inline-block" style={zoomTransformStyle}>
                <img
                  src={`data:image/jpeg;base64,${activeImage.preprocessedB64}`}
                  alt="Preprocessed"
                  className="block max-h-[52vh] w-auto object-contain"
                />
                {activeImage.result && (
                  <DetectionSpotlightOverlay
                    width={activeImage.result.width}
                    height={activeImage.result.height}
                    selectedDetection={selectedDetection}
                    hoveredDetection={hoveredDetection}
                  />
                )}
              </div>
            </div>
          ) : activeImage.result?.annotated_jpeg_b64 ? (
            <div className="studio-stage flex flex-1 items-center justify-center">
              <ViewfinderReticles label={`VISION STAGE · ${activeImage.result.task.toUpperCase()}`} />
              <div className="relative inline-block" style={zoomTransformStyle}>
                <img
                  src={`data:image/jpeg;base64,${activeImage.result.annotated_jpeg_b64}`}
                  alt="YOLO Result"
                  className="block max-h-[52vh] w-auto object-contain"
                />
                <DetectionSpotlightOverlay
                  width={activeImage.result.width}
                  height={activeImage.result.height}
                  selectedDetection={selectedDetection}
                  hoveredDetection={hoveredDetection}
                />
              </div>
            </div>
          ) : (
            <div className="studio-stage flex flex-1 items-center justify-center">
              <ViewfinderReticles label="RAW INPUT STAGE" />
              <img src={activeImage.previewUrl} alt="Original" className="max-h-[52vh] max-w-full object-contain" />
            </div>
          )
        ) : isVideoReplayReady && videoSessionId && activeReplayFrame ? (
          <div className="studio-stage flex flex-1 items-center justify-center">
            <ViewfinderReticles label="REPLAY STREAM · HUD" />
            <div className="relative inline-block" style={zoomTransformStyle}>
              <img
                src={api.quickVideoFrameUrl(
                  videoSessionId,
                  activeReplayFrame.frame_idx,
                  viewMode === "preprocessed" ? "preprocessed" : "annotated"
                )}
                alt="Video Replay Frame"
                className="block max-h-[48vh] w-auto object-contain"
              />
              <DetectionSpotlightOverlay
                width={activeReplayFrame.width || 0}
                height={activeReplayFrame.height || 0}
                selectedDetection={selectedDetection}
                hoveredDetection={hoveredDetection}
              />
            </div>
          </div>
        ) : !videoFrame ? (
          videoPreviewUrl && videoState !== "starting" ? (
            <div className="studio-stage flex flex-1 flex-col items-center justify-center gap-2 p-2">
              <ViewfinderReticles label="VIDEO SOURCE PREVIEW" />
              <video src={videoPreviewUrl} controls className="max-h-[48vh] w-auto rounded" />
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-zinc-400">
              <Film className="mx-auto mb-2 h-8 w-8 text-zinc-300" />
              <span>
                {videoState === "starting"
                  ? "正在載入模型與開啟串流..."
                  : "請於步驟 1 上傳影片或輸入鏡頭參數"}
              </span>
            </div>
          )
        ) : (
          <div className="studio-stage flex flex-1 items-center justify-center">
            <ViewfinderReticles label="LIVE INFERENCE HUD" />
            <div className="relative inline-block" style={zoomTransformStyle}>
              <img
                src={`data:image/jpeg;base64,${
                  viewMode === "preprocessed"
                    ? videoFrame.preprocessed_jpeg_b64
                    : videoFrame.annotated_jpeg_b64
                }`}
                alt="Video Stream"
                className="block max-h-[48vh] w-auto object-contain"
              />
              <DetectionSpotlightOverlay
                width={videoFrame.width || 0}
                height={videoFrame.height || 0}
                selectedDetection={selectedDetection}
                hoveredDetection={hoveredDetection}
              />
            </div>
          </div>
        )}
      </div>

      {/* Video Replay / Live Progress Dock */}
      {mediaTab === "video" && isVideoReplayReady && videoSummary && activeReplayFrame && (
        <div className="studio-panel px-3.5 py-2.5 text-xs">
          <div className="mb-1 flex items-center justify-between text-[11px] text-zinc-600">
            <span className="font-semibold text-emerald-700">
              ✓ 完整回放 ({formatVideoDuration(activeReplayFrame.t)} /{" "}
              {formatVideoDuration(videoSummary.processed_frames / (videoSummary.fps || 30))})
            </span>
            <span className="font-mono">
              #{activeReplayFrame.frame_idx + 1} / {videoSummary.processed_frames}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(0, videoSummary.processed_frames - 1)}
            value={replayIdx}
            onChange={(e) => onSetReplayIdx(parseInt(e.target.value, 10))}
            className="mb-2 w-full accent-indigo-600"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onToggleReplayPlay}
                className="flex items-center gap-1 rounded-full bg-zinc-900 px-3 py-1 font-semibold text-white hover:bg-zinc-800"
              >
                {replayPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                <span>{replayPlaying ? "暫停" : "播放"}</span>
              </button>
              <button
                type="button"
                onClick={() => onSetReplayIdx(Math.max(0, replayIdx - 1))}
                className="rounded-full border border-zinc-200 px-2.5 py-1 text-zinc-700 hover:bg-zinc-50"
              >
                上一幀
              </button>
              <button
                type="button"
                onClick={() =>
                  onSetReplayIdx(Math.min(videoSummary.processed_frames - 1, replayIdx + 1))
                }
                className="rounded-full border border-zinc-200 px-2.5 py-1 text-zinc-700 hover:bg-zinc-50"
              >
                下一幀
              </button>
            </div>
            <div className="flex items-center gap-1">
              {[0.5, 1, 2].map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onSetReplaySpeed(r)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    replaySpeed === r ? "bg-indigo-600 text-white" : "bg-zinc-100 text-zinc-600"
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {mediaTab === "video" && !isVideoReplayReady && videoFrame && (
        <div className="studio-panel px-3.5 py-2 text-xs">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-indigo-700">
              進度 {videoFrame.progress_pct ?? 0}% · Frame {(videoFrame.frame_idx ?? 0) + 1}
              {videoFrame.total_frames ? `/${videoFrame.total_frames}` : ""}
            </span>
            <span className="font-mono text-zinc-500">
              剩餘 {formatVideoDuration(videoFrame.eta_sec)} · {videoFrame.actual_fps ?? "-"} FPS
            </span>
          </div>
          <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-zinc-200">
            <div
              style={{ width: `${Math.min(100, Math.max(2, videoFrame.progress_pct ?? 0))}%` }}
              className="h-full rounded-full bg-indigo-600 transition-all"
            />
          </div>
          <div className="flex items-center gap-1.5">
            {videoState === "paused" ? (
              <button
                type="button"
                onClick={() => onSendVideoCmd({ action: "resume" })}
                className="flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 font-semibold text-white"
              >
                <Play className="h-3 w-3" />
                <span>繼續</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSendVideoCmd({ action: "pause" })}
                disabled={!isVideoBusy}
                className="flex items-center gap-1 rounded-full bg-amber-500 px-3 py-1 font-semibold text-white disabled:opacity-40"
              >
                <Pause className="h-3 w-3" />
                <span>暫停</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onSendVideoCmd({ action: "step", delta: -1 })}
              disabled={!isVideoBusy}
              className="rounded-full border border-zinc-200 px-2.5 py-1 text-zinc-700 disabled:opacity-40"
            >
              上一幀
            </button>
            <button
              type="button"
              onClick={() => onSendVideoCmd({ action: "step", delta: 1 })}
              disabled={!isVideoBusy}
              className="rounded-full border border-zinc-200 px-2.5 py-1 text-zinc-700 disabled:opacity-40"
            >
              下一幀
            </button>
          </div>
        </div>
      )}

      {/* Compact Bottom Detections & Spotlight Drawer */}
      <div className="studio-panel flex h-48 flex-col overflow-hidden p-3 text-xs">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2">
          <div className="flex items-center gap-2">
            <Crosshair className="h-3.5 w-3.5 text-amber-500" />
            <span className="font-bold text-zinc-900">
              偵測摘要與物件定位 ({filteredDetections.length}/{currentSummary?.detection_count ?? 0})
            </span>
            {currentSummary && (
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600">
                前處理 {currentSummary.preprocess_ms}ms · YOLO {currentSummary.inference_ms}ms
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {currentSummary?.class_counts &&
              Object.entries(currentSummary.class_counts)
                .slice(0, 4)
                .map(([cls, cnt]) => {
                  const active = detSearchText.trim().toLowerCase() === cls.toLowerCase();
                  return (
                    <button
                      key={cls}
                      type="button"
                      onClick={() => onChangeDetSearchText(active ? "" : cls)}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        active
                          ? "bg-indigo-600 text-white"
                          : "border border-indigo-200 bg-indigo-50 text-indigo-700"
                      }`}
                    >
                      {cls}×{cnt}
                    </button>
                  );
                })}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-zinc-400" />
              <input
                value={detSearchText}
                onChange={(e) => onChangeDetSearchText(e.target.value)}
                placeholder="篩選類別..."
                className="w-28 rounded-full border border-zinc-200 bg-zinc-50 py-0.5 pl-6 pr-5 text-[10px] text-zinc-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              {detSearchText && (
                <button
                  type="button"
                  onClick={() => onChangeDetSearchText("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
          {filteredDetections.map((det) => {
            const isSelected = selectedDetIndex === det.index;
            return (
              <div
                key={det.index}
                onClick={() => {
                  const next = isSelected ? null : det.index;
                  onSelectDetIndex(next);
                  if (next !== null && mediaTab === "images" && viewMode === "grid") {
                    onChangeViewMode("annotated");
                  }
                }}
                onMouseEnter={() => onHoverDetIndex(det.index)}
                onMouseLeave={() => onHoverDetIndex(null)}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                  isSelected
                    ? "border-amber-400 bg-amber-50 ring-1 ring-amber-300"
                    : "border-zinc-200 bg-zinc-50/70 hover:border-indigo-300 hover:bg-indigo-50/40"
                }`}
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-zinc-800">
                    #{det.index} {det.cls_name}
                  </div>
                  <div className="truncate font-mono text-[9px] text-zinc-400">
                    [{det.bbox.join(",")}]
                  </div>
                </div>
                <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700">
                  {(det.conf * 100).toFixed(0)}%
                </span>
              </div>
            );
          })}
          {filteredDetections.length === 0 && (
            <p className="col-span-2 py-4 text-center text-[11px] text-zinc-400">
              {currentSummary ? "無符合的偵測物件" : "執行辨識後點擊物件可即時於畫布亮框定位"}
            </p>
          )}
        </div>
      </div>
    </section>
  );
};
