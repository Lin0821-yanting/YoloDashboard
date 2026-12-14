import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  FastForward,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
} from "lucide-react";
import { api } from "../api/client";
import { CanvasOverlay } from "../components/CanvasOverlay";
import { PlaybackFrame, VideoEvent, VideoPlaybackData, VideoRecord } from "../types";

interface ReviewQueueProps {
  runId: string | null;
  initialVideoId: string | null;
}

export const ReviewQueue: React.FC<ReviewQueueProps> = ({ runId, initialVideoId }) => {
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [currentVideoId, setCurrentVideoId] = useState<string | null>(initialVideoId);
  const [playback, setPlayback] = useState<VideoPlaybackData | null>(null);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [highlightMode, setHighlightMode] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showRois, setShowRois] = useState(true);
  const [showRuleOverlays, setShowRuleOverlays] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!runId) return;
    api.listRunVideos(runId, onlyAlerts).then((res) => {
      setVideos(res.videos);
      if (res.videos.length > 0) {
        if (!currentVideoId || !res.videos.some((v) => v.id === currentVideoId)) {
          setCurrentVideoId(res.videos[0].id);
        }
      }
    });
  }, [runId, onlyAlerts]);

  useEffect(() => {
    if (initialVideoId) setCurrentVideoId(initialVideoId);
  }, [initialVideoId]);

  useEffect(() => {
    if (!currentVideoId) return;
    setPlayback(null);
    setCurrentTime(0);
    setIsPlaying(false);
    api.getVideoPlayback(currentVideoId).then((data) => {
      setPlayback(data);
    });
  }, [currentVideoId]);

  const currentIdx = videos.findIndex((v) => v.id === currentVideoId);

  const switchVideo = useCallback(
    (delta: number) => {
      if (videos.length === 0) return;
      const next = (currentIdx + delta + videos.length) % videos.length;
      setCurrentVideoId(videos[next].id);
    },
    [videos, currentIdx]
  );

  const seekTo = useCallback((sec: number) => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = Math.max(0, sec);
    setCurrentTime(videoRef.current.currentTime);
  }, []);

  const jumpEvent = useCallback(
    (delta: number) => {
      const events: VideoEvent[] = playback?.events || [];
      if (events.length === 0) return;
      if (delta > 0) {
        const nextEv = events.find((ev) => ev.start_sec > currentTime + 0.15) || events[0];
        seekTo(Math.max(0, nextEv.start_sec - 1.0));
      } else {
        const prevCandidates = events.filter((ev) => ev.start_sec < currentTime - 1.5);
        const prevEv =
          prevCandidates.length > 0
            ? prevCandidates[prevCandidates.length - 1]
            : events[events.length - 1];
        seekTo(Math.max(0, prevEv.start_sec - 1.0));
      }
    },
    [playback, currentTime, seekTo]
  );

  const currentFrameData: PlaybackFrame | null = useMemo(() => {
    if (!playback || playback.frames.length === 0) return null;
    const fps = playback.fps || 30;
    const idx = Math.min(
      playback.frames.length - 1,
      Math.max(0, Math.round(currentTime * fps))
    );
    return playback.frames[idx] || null;
  }, [playback, currentTime]);

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        const t = v.currentTime;
        setCurrentTime(t);

        if (highlightMode && playback && playback.events.length > 0 && !v.paused) {
          const pad = 1.5;
          const insideAny = playback.events.some(
            (ev) => t >= Math.max(0, ev.start_sec - pad) && t <= ev.end_sec + pad
          );
          if (!insideAny) {
            const nextEv = playback.events.find((ev) => ev.start_sec - pad > t);
            if (nextEv) {
              v.currentTime = Math.max(0, nextEv.start_sec - pad);
            } else if (videos.length > 1) {
              switchVideo(1);
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [highlightMode, playback, videos.length, switchVideo]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === "ArrowUp") {
        e.preventDefault();
        switchVideo(-1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        switchVideo(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        const fps = playback?.fps || 30;
        if (videoRef.current) videoRef.current.pause();
        setIsPlaying(false);
        seekTo(currentTime - 1 / fps);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const fps = playback?.fps || 30;
        if (videoRef.current) videoRef.current.pause();
        setIsPlaying(false);
        seekTo(currentTime + 1 / fps);
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        jumpEvent(1);
      } else if (e.key.toLowerCase() === "p") {
        e.preventDefault();
        jumpEvent(-1);
      } else if (e.key === " ") {
        e.preventDefault();
        const v = videoRef.current;
        if (!v) return;
        if (v.paused) {
          v.play();
          setIsPlaying(true);
        } else {
          v.pause();
          setIsPlaying(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [switchVideo, jumpEvent, seekTo, currentTime, playback]);

  if (!runId) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-sm text-slate-500">
        請先從「批次結果牆」選擇一部影片或執行一次辨識任務。
      </div>
    );
  }

  return (
    <div className="grid h-full grid-cols-12 gap-3 bg-slate-50 p-3">
      {/* Left: Video + Canvas + Event Timeline */}
      <div className="col-span-9 flex flex-col gap-2 overflow-hidden">
        {/* Top bar */}
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs shadow-sm">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-slate-800">
              {videos[currentIdx]?.filename || "請選擇影片"}
            </span>
            <span className="text-slate-500">
              {currentTime.toFixed(2)}s / {duration.toFixed(2)}s · Frame{" "}
              {currentFrameData?.frame_idx ?? 0}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setHighlightMode((v) => !v)}
              className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                highlightMode
                  ? "bg-amber-500 text-white shadow-sm"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
              title="自動跳過正常畫面，僅連播異常觸發前後片段"
            >
              <Sparkles className="h-3.5 w-3.5" /> 只看觸發片段 (Highlight)
            </button>
            <button
              onClick={() => setShowBoxes((v) => !v)}
              className={`flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                showBoxes
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              <Eye className="h-3.5 w-3.5" /> 框線
            </button>
            <button
              onClick={() => setShowRois((v) => !v)}
              className={`rounded-md border px-2 py-1 font-medium ${
                showRois
                  ? "border-violet-200 bg-violet-50 text-violet-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              ROI
            </button>
            <button
              onClick={() => setShowRuleOverlays((v) => !v)}
              className={`rounded-md border px-2 py-1 font-medium ${
                showRuleOverlays
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              規則
            </button>
          </div>
        </div>

        {/* Player Container */}
        <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-900 shadow-sm">
          {currentVideoId ? (
            <div className="relative max-h-full max-w-full">
              <video
                key={currentVideoId}
                ref={videoRef}
                src={api.videoStreamUrl(currentVideoId)}
                onLoadedMetadata={(e) => {
                  setDuration(e.currentTarget.duration || 0);
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  if (videos.length > 1) switchVideo(1);
                }}
                className="block max-h-[65vh] w-auto"
              />
              <CanvasOverlay
                width={playback?.width || 1280}
                height={playback?.height || 720}
                detections={currentFrameData?.detections || []}
                overlays={currentFrameData?.overlays || []}
                rois={playback?.rois || []}
                showBoxes={showBoxes}
                showRois={showRois}
                showRuleOverlays={showRuleOverlays}
              />
            </div>
          ) : (
            <div className="text-xs text-slate-300">無可播放影片</div>
          )}
        </div>

        {/* Event Colored Timeline */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div
            onClick={(e) => {
              if (!duration) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              seekTo(ratio * duration);
            }}
            className="relative mb-3 h-4 cursor-pointer overflow-hidden rounded-full bg-slate-200"
          >
            {duration > 0 &&
              (playback?.events || []).map((ev) => {
                const leftPct = (ev.start_sec / duration) * 100;
                const widthPct = Math.max(1.2, ((ev.end_sec - ev.start_sec) / duration) * 100);
                return (
                  <div
                    key={ev.id}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    title={`${ev.rule_name}: ${ev.message}`}
                    className="absolute inset-y-0 bg-rose-500"
                  />
                );
              })}
            {duration > 0 && (
              <div
                style={{ left: `${(currentTime / duration) * 100}%` }}
                className="absolute inset-y-0 w-1 bg-blue-600 shadow"
              />
            )}
          </div>

          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <button
                onClick={() => switchVideo(-1)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100"
                title="上一部 (↑)"
              >
                <ChevronUp className="h-4 w-4" />
              </button>
              <button
                onClick={() => switchVideo(1)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100"
                title="下一部 (↓)"
              >
                <ChevronDown className="h-4 w-4" />
              </button>
              <button
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  if (v.paused) v.play();
                  else v.pause();
                }}
                className="flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
              >
                {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {isPlaying ? "暫停" : "播放"}
              </button>
              <button
                onClick={() => jumpEvent(-1)}
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                title="上一個觸發事件 (P)"
              >
                <SkipBack className="h-3.5 w-3.5" /> 上一事件 (P)
              </button>
              <button
                onClick={() => jumpEvent(1)}
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100"
                title="下一個觸發事件 (N)"
              >
                下一事件 (N) <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-slate-500">
              <FastForward className="h-3.5 w-3.5" />
              <span>快捷鍵: ↑/↓ 換片 · N/P 跳事件 · ←/→ 單幀 · Space 播放</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Playlist & Events */}
      <div className="col-span-3 flex flex-col gap-3 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="text-xs font-bold text-slate-800">連續檢閱清單 ({videos.length})</h3>
            <label className="flex items-center gap-1 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={onlyAlerts}
                onChange={(e) => setOnlyAlerts(e.target.checked)}
              />
              僅異常
            </label>
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto">
            {videos.map((v) => (
              <div
                key={v.id}
                onClick={() => setCurrentVideoId(v.id)}
                className={`cursor-pointer rounded-lg border px-2.5 py-2 text-xs transition ${
                  v.id === currentVideoId
                    ? "border-blue-500 bg-blue-50/70"
                    : "border-slate-200 bg-slate-50/60 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium text-slate-800">{v.filename}</span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      v.alert_count > 0
                        ? "bg-rose-600 text-white"
                        : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {v.alert_count > 0 ? `ALERT ${v.alert_count}` : "PASS"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex h-64 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <h3 className="mb-2 border-b border-slate-100 pb-2 text-xs font-bold text-slate-800">
            本片觸發區間 ({playback?.events?.length || 0})
          </h3>
          <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
            {(playback?.events || []).map((ev) => (
              <div
                key={ev.id}
                onClick={() => seekTo(Math.max(0, ev.start_sec - 0.5))}
                className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 p-2 hover:border-rose-300 hover:bg-rose-50/40"
              >
                <div className="flex justify-between font-mono font-semibold text-rose-600">
                  <span>{ev.start_sec.toFixed(1)}s ~ {ev.end_sec.toFixed(1)}s</span>
                  <span>#{ev.start_frame}-{ev.end_frame}</span>
                </div>
                <div className="mt-0.5 font-medium text-slate-800">{ev.rule_name}</div>
                <div className="text-slate-600">{ev.message}</div>
              </div>
            ))}
            {(!playback?.events || playback.events.length === 0) && (
              <p className="text-slate-400">本片未觸發任何異常事件。</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
