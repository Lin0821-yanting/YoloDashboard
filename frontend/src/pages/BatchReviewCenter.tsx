import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FastForward,
  Filter,
  LayoutGrid,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Sparkles,
  SplitSquareHorizontal,
} from "lucide-react";
import { api } from "../api/client";
import { CanvasOverlay } from "../components/CanvasOverlay";
import {
  PlaybackFrame,
  RunRecord,
  VideoEvent,
  VideoPlaybackData,
  VideoRecord,
} from "../types";

interface BatchReviewCenterProps {
  selectedRunId: string | null;
  onSelectRunId: (id: string) => void;
  initialVideoId: string | null;
}

const PRE_ROLL_SEC = 0.5;

export const BatchReviewCenter: React.FC<BatchReviewCenterProps> = ({
  selectedRunId,
  onSelectRunId,
  initialVideoId,
}) => {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [currentVideoId, setCurrentVideoId] = useState<string | null>(initialVideoId);
  const [viewMode, setViewMode] = useState<"split" | "wall">("split");

  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [highlightMode, setHighlightMode] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [bannerMsg, setBannerMsg] = useState("");
  const [videoLoadError, setVideoLoadError] = useState("");
  const [compatMode, setCompatMode] = useState(false);

  const [playback, setPlayback] = useState<VideoPlaybackData | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [activeEventIdx, setActiveEventIdx] = useState<number>(-1);
  const [eventJumpTip, setEventJumpTip] = useState<string>("");

  const [showBoxes, setShowBoxes] = useState(true);
  const [showRois, setShowRois] = useState(true);
  const [showRuleOverlays, setShowRuleOverlays] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const autoResumeHighlightRef = useRef<boolean>(false);
  const consumedInitialRef = useRef<string | null>(null);

  const loadRuns = useCallback(async () => {
    try {
      const res = await api.listRuns();
      setRuns(res.runs);
      if (!selectedRunId && res.runs.length > 0) {
        onSelectRunId(res.runs[0].id);
      }
    } catch {
      // ignore transient load failure
    }
  }, [selectedRunId, onSelectRunId]);

  const loadVideos = useCallback(
    async (rid: string, filterAlerts: boolean) => {
      const res = await api.listRunVideos(rid, filterAlerts);
      setVideos(res.videos);
      if (res.videos.length > 0) {
        setCurrentVideoId((prev) => {
          if (
            initialVideoId &&
            consumedInitialRef.current !== initialVideoId &&
            res.videos.some((v) => v.id === initialVideoId)
          ) {
            consumedInitialRef.current = initialVideoId;
            return initialVideoId;
          }
          if (prev && res.videos.some((v) => v.id === prev)) {
            return prev;
          }
          return res.videos[0].id;
        });
      } else {
        setCurrentVideoId(null);
      }
    },
    [initialVideoId]
  );

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (initialVideoId) {
      setCurrentVideoId(initialVideoId);
      setViewMode("split");
    }
  }, [initialVideoId]);

  useEffect(() => {
    if (selectedRunId) {
      loadVideos(selectedRunId, onlyAlerts).catch((e) => {
        setBannerMsg(e instanceof Error ? e.message : String(e));
      });
    }
  }, [selectedRunId, onlyAlerts, loadVideos]);

  useEffect(() => {
    if (!currentVideoId) {
      setPlayback(null);
      setDuration(0);
      setCurrentTime(0);
      setActiveEventIdx(-1);
      return;
    }
    let cancelled = false;
    setVideoLoadError("");
    setCompatMode(false);
    setEventJumpTip("");
    setActiveEventIdx(-1);
    setPlayback(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);

    api
      .getVideoPlayback(currentVideoId)
      .then((data) => {
        if (!cancelled) {
          setPlayback(data);
          if (data.total_frames > 0 && data.fps > 0) {
            setDuration((prev) => (prev > 0 ? prev : data.total_frames / data.fps));
          }
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setVideoLoadError(e instanceof Error ? e.message : String(e));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentVideoId]);

  const sortedEvents: VideoEvent[] = useMemo(() => {
    const raw = playback?.events || [];
    return [...raw].sort((a, b) => a.start_sec - b.start_sec || a.start_frame - b.start_frame);
  }, [playback]);

  const currentIdx = videos.findIndex((v) => v.id === currentVideoId);

  const stats = useMemo(() => {
    const alertVideos = videos.filter((v) => v.alert_count > 0).length;
    const totalAlerts = videos.reduce((sum, v) => sum + (v.alert_count || 0), 0);
    return { totalVideos: videos.length, alertVideos, totalAlerts };
  }, [videos]);

  const switchVideo = useCallback(
    (delta: number) => {
      if (videos.length === 0) return;
      const baseIdx = currentIdx >= 0 ? currentIdx : 0;
      const next = (baseIdx + delta + videos.length) % videos.length;
      setCurrentVideoId(videos[next].id);
    },
    [videos, currentIdx]
  );

  const seekTo = useCallback((sec: number) => {
    const target = Math.max(0, sec);
    const v = videoRef.current;
    if (v && !compatMode) {
      try {
        v.currentTime = target;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    setCurrentTime(target);
  }, [compatMode]);

  const jumpEvent = useCallback(
    (delta: number) => {
      if (sortedEvents.length === 0) {
        setEventJumpTip("本片沒有規則觸發事件");
        return;
      }

      const jumpSecOf = (ev: VideoEvent) => Math.max(0, ev.start_sec - PRE_ROLL_SEC);

      // Determine which event index we are currently inspecting or nearest to
      let currentEvIdx = activeEventIdx;
      if (
        currentEvIdx < 0 ||
        currentEvIdx >= sortedEvents.length ||
        Math.abs(currentTime - jumpSecOf(sortedEvents[currentEvIdx])) > 1.2
      ) {
        // Match event containing currentTime (including pre-roll window)
        currentEvIdx = sortedEvents.findIndex(
          (ev) => currentTime >= jumpSecOf(ev) - 0.15 && currentTime <= ev.end_sec + 0.3
        );
      }

      let nextIdx: number;
      if (sortedEvents.length === 1) {
        nextIdx = 0;
        setEventJumpTip("本片僅有 1 個觸發事件（已定位至 1/1）");
      } else if (currentEvIdx >= 0) {
        nextIdx =
          delta > 0
            ? (currentEvIdx + 1) % sortedEvents.length
            : (currentEvIdx - 1 + sortedEvents.length) % sortedEvents.length;
        setEventJumpTip("");
      } else if (delta > 0) {
        const idx = sortedEvents.findIndex((ev) => ev.start_sec > currentTime + 0.1);
        nextIdx = idx >= 0 ? idx : 0;
        setEventJumpTip("");
      } else {
        let idx = -1;
        for (let i = sortedEvents.length - 1; i >= 0; i--) {
          if (sortedEvents[i].end_sec < currentTime - 0.1) {
            idx = i;
            break;
          }
        }
        nextIdx = idx >= 0 ? idx : sortedEvents.length - 1;
        setEventJumpTip("");
      }

      setActiveEventIdx(nextIdx);
      seekTo(jumpSecOf(sortedEvents[nextIdx]));
    },
    [sortedEvents, activeEventIdx, currentTime, seekTo]
  );

  const switchToNextAlertVideo = useCallback(
    (fromPlay: boolean) => {
      if (videos.length === 0) return false;
      const start = currentIdx >= 0 ? currentIdx : -1;
      let found: VideoRecord | null = null;
      for (let offset = 1; offset <= videos.length; offset++) {
        const candidate = videos[(start + offset + videos.length) % videos.length];
        if (candidate.alert_count > 0) {
          found = candidate;
          break;
        }
      }

      if (!found) {
        if (videoRef.current) videoRef.current.pause();
        setIsPlaying(false);
        setEventJumpTip("此批次所有影片皆無異常事件，已停止精華模式播放");
        return false;
      }

      if (found.id === currentVideoId) {
        // Only this video has alerts; pause cleanly after its highlights finish
        if (videoRef.current) videoRef.current.pause();
        setIsPlaying(false);
        setEventJumpTip("本批僅有此部異常影片，異常精華片段已播畢");
        return false;
      }

      autoResumeHighlightRef.current = fromPlay;
      setEventJumpTip(`已自動跳過無異常畫面 → ${found.filename}`);
      setCurrentVideoId(found.id);
      return true;
    },
    [videos, currentIdx, currentVideoId]
  );

  const toggleHighlightMode = () => {
    const next = !highlightMode;
    setHighlightMode(next);
    if (next) {
      if (playback && sortedEvents.length === 0) {
        const wasPlaying = Boolean(videoRef.current && !videoRef.current.paused);
        switchToNextAlertVideo(wasPlaying);
      } else if (sortedEvents.length > 0) {
        const pad = 1.5;
        const insideAny = sortedEvents.some(
          (ev) => currentTime >= Math.max(0, ev.start_sec - pad) && currentTime <= ev.end_sec + pad
        );
        if (!insideAny) {
          seekTo(Math.max(0, sortedEvents[0].start_sec - pad));
        }
      }
    }
  };

  const togglePlay = useCallback(() => {
    if (compatMode) {
      if (!isPlaying && highlightMode && playback && sortedEvents.length === 0) {
        switchToNextAlertVideo(true);
        return;
      }
      setIsPlaying((prev) => {
        if (!prev && duration > 0 && currentTime >= duration - 0.05) {
          setCurrentTime(0);
        }
        return !prev;
      });
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [compatMode, isPlaying, highlightMode, playback, sortedEvents.length, switchToNextAlertVideo, duration, currentTime]);

  const currentFrameData: PlaybackFrame | null = useMemo(() => {
    if (!playback || playback.frames.length === 0) return null;
    const fps = playback.fps || 30;
    const idx = Math.min(
      playback.frames.length - 1,
      Math.max(0, Math.round(currentTime * fps))
    );
    return playback.frames[idx] || null;
  }, [playback, currentTime]);

  const activeFrameIdx = useMemo(() => {
    if (currentFrameData) return currentFrameData.frame_idx;
    const fps = playback?.fps || videos[currentIdx]?.fps || 30;
    const total = playback?.total_frames || videos[currentIdx]?.total_frames || 1;
    return Math.min(Math.max(0, total - 1), Math.max(0, Math.round(currentTime * fps)));
  }, [currentFrameData, playback, videos, currentIdx, currentTime]);

  useEffect(() => {
    if (!playback || !autoResumeHighlightRef.current) return;
    if (sortedEvents.length === 0) return;
    if (compatMode) {
      autoResumeHighlightRef.current = false;
      const targetSec = Math.max(0, sortedEvents[0].start_sec - 1.5);
      setCurrentTime(targetSec);
      setIsPlaying(true);
      return;
    }
    const v = videoRef.current;
    if (!v) return;
    autoResumeHighlightRef.current = false;
    const targetSec = Math.max(0, sortedEvents[0].start_sec - 1.5);
    const tryPlay = () => {
      try {
        v.currentTime = targetSec;
      } catch {
        // ignore if metadata pending
      }
      setCurrentTime(targetSec);
      v.play().catch(() => {});
    };
    if (v.readyState >= 1) {
      tryPlay();
    }
  }, [playback, sortedEvents, compatMode]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (compatMode) {
        if (isPlaying) {
          const maxDur =
            duration > 0
              ? duration
              : (playback?.total_frames || 48) / (playback?.fps || 30);
          setCurrentTime((prev) => {
            let nextT = prev + dt;
            if (highlightMode && playback) {
              if (sortedEvents.length === 0) {
                setIsPlaying(false);
                switchToNextAlertVideo(true);
                return prev;
              }
              const pad = 1.5;
              const insideAny = sortedEvents.some(
                (ev) => nextT >= Math.max(0, ev.start_sec - pad) && nextT <= ev.end_sec + pad
              );
              if (!insideAny) {
                const nextEv = sortedEvents.find((ev) => ev.start_sec - pad > nextT);
                if (nextEv) {
                  nextT = Math.max(0, nextEv.start_sec - pad);
                } else {
                  setIsPlaying(false);
                  switchToNextAlertVideo(true);
                  return prev;
                }
              }
            }
            if (nextT >= maxDur) {
              setIsPlaying(false);
              if (highlightMode) {
                switchToNextAlertVideo(true);
              } else if (videos.length > 1) {
                switchVideo(1);
              }
              return maxDur;
            }
            return nextT;
          });
        }
        rafId = requestAnimationFrame(tick);
        return;
      }

      const v = videoRef.current;
      if (v) {
        const t = v.currentTime || 0;
        setCurrentTime(t);

        if (highlightMode && playback && !v.paused) {
          if (sortedEvents.length === 0) {
            v.pause();
            switchToNextAlertVideo(true);
          } else {
            const pad = 1.5;
            const insideAny = sortedEvents.some(
              (ev) => t >= Math.max(0, ev.start_sec - pad) && t <= ev.end_sec + pad
            );
            if (!insideAny) {
              const nextEv = sortedEvents.find((ev) => ev.start_sec - pad > t);
              if (nextEv) {
                v.currentTime = Math.max(0, nextEv.start_sec - pad);
              } else {
                v.pause();
                switchToNextAlertVideo(true);
              }
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [compatMode, isPlaying, duration, highlightMode, playback, sortedEvents, videos.length, switchVideo, switchToNextAlertVideo]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== "split") return;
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
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, switchVideo, jumpEvent, seekTo, togglePlay, currentTime, playback]);

  const handleRecompute = async () => {
    if (!selectedRunId) return;
    setRecomputing(true);
    setBannerMsg("");
    try {
      const res = await api.recomputeRun(selectedRunId);
      setBannerMsg(`已免重跑 YOLO 完成邏輯重算！最新異常事件總數：${res.total_alerts}`);
      await loadVideos(selectedRunId, onlyAlerts);
      if (currentVideoId) {
        const pb = await api.getVideoPlayback(currentVideoId);
        setPlayback(pb);
      }
    } catch (e) {
      setBannerMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setRecomputing(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 bg-slate-50 p-3.5" translate="no">
      {/* Shared Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold text-slate-700">執行批次：</span>
          <select
            value={selectedRunId || ""}
            onChange={(e) => onSelectRunId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          >
            {runs.length === 0 && <option value="">尚無執行紀錄</option>}
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.started_at.slice(0, 19).replace("T", " ")} · {r.mode} · {r.status}
              </option>
            ))}
          </select>

          <button
            onClick={() => setOnlyAlerts((v) => !v)}
            title="【影片清單過濾】隱藏所有 PASS 正常影片，左側清單／封面牆僅顯示有觸發事件的影片"
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              onlyAlerts
                ? "border-rose-300 bg-rose-50 text-rose-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>{onlyAlerts ? "只看異常影片（篩選中）" : "只看異常影片"}</span>
          </button>

          <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600">
            共 {stats.totalVideos} 部 · {stats.alertVideos} 部異常 · {stats.totalAlerts} 筆事件
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
            <button
              onClick={() => setViewMode("split")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === "split"
                  ? "bg-white text-blue-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <SplitSquareHorizontal className="h-3.5 w-3.5" />
              <span>檢閱播放</span>
            </button>
            <button
              onClick={() => setViewMode("wall")}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === "wall"
                  ? "bg-white text-blue-700 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>總覽封面牆</span>
            </button>
          </div>

          <button
            onClick={handleRecompute}
            disabled={!selectedRunId || recomputing}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
            title="修改規則參數後不用重跑 YOLO，直接讀取快取秒速重新判定所有影片"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recomputing ? "animate-spin" : ""}`} />
            <span>{recomputing ? "快取重算中..." : "改邏輯免重跑重算"}</span>
          </button>

          {selectedRunId && (
            <a
              href={api.exportRunCsvUrl(selectedRunId)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>匯出 CSV</span>
            </a>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-medium text-blue-800">
          {bannerMsg}
        </div>
      )}

      {/* Main Workspace */}
      {!selectedRunId ? (
        <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-sm text-slate-500">
          尚無執行批次，請先到「專案與來源」建立或執行一次辨識任務。
        </div>
      ) : viewMode === "wall" ? (
        /* Fullscreen Thumbnail Wall */
        <div className="flex-1 overflow-y-auto">
          {videos.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-sm text-slate-500">
              {onlyAlerts ? "此批次沒有異常觸發影片" : "此批次尚無影片紀錄"}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {videos.map((v) => {
                const hasAlert = v.alert_count > 0;
                return (
                  <div
                    key={v.id}
                    onClick={() => {
                      setCurrentVideoId(v.id);
                      setViewMode("split");
                    }}
                    className={`group cursor-pointer overflow-hidden rounded-xl border bg-white shadow-sm transition hover:shadow-md ${
                      hasAlert
                        ? "border-rose-300 hover:border-rose-400"
                        : "border-slate-200 hover:border-blue-400"
                    }`}
                  >
                    <div className="relative aspect-video bg-slate-900">
                      <img
                        src={api.videoThumbnailUrl(v.id)}
                        alt={v.filename}
                        className="h-full w-full object-cover opacity-95 transition group-hover:opacity-100"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = "none";
                        }}
                      />
                      <div className="absolute right-2 top-2">
                        {hasAlert ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow">
                            <AlertCircle className="h-3 w-3" />
                            <span>ALERT {v.alert_count}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>PASS</span>
                          </span>
                        )}
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center bg-slate-900/35 opacity-0 transition group-hover:opacity-100">
                        <span className="flex items-center gap-1 rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow">
                          <Play className="h-3.5 w-3.5" />
                          <span>點此進入檢閱</span>
                        </span>
                      </div>
                    </div>
                    <div className="p-3">
                      <div className="truncate text-sm font-semibold text-slate-800">{v.filename}</div>
                      <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                        <span>{v.total_frames} 幀 · {v.fps.toFixed(1)} FPS</span>
                        <span>{v.status}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        /* Unified Split Reviewer: Left Thumbnail Video List + Right Video & Timeline Player */
        <div className="grid flex-1 grid-cols-12 gap-3 overflow-hidden">
          {/* Left Column: Batch Video Thumbnail List + 本片觸發區間 */}
          <div className="col-span-4 flex flex-col gap-3 overflow-hidden lg:col-span-3">
            {/* Video List with Thumbnails */}
            <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold text-slate-800">
                  影片結果清單 ({videos.length})
                </h3>
                <span className="text-[10px] text-slate-400">點卡片直接播放檢閱</span>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {videos.length === 0 && (
                  <p className="py-6 text-center text-xs text-slate-400">
                    {onlyAlerts ? "此批次沒有異常觸發影片" : "此批次尚無影片"}
                  </p>
                )}
                {videos.map((v) => {
                  const active = v.id === currentVideoId;
                  const hasAlert = v.alert_count > 0;
                  return (
                    <div
                      key={v.id}
                      onClick={() => setCurrentVideoId(v.id)}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg border p-1.5 text-xs transition ${
                        active
                          ? "border-blue-500 bg-blue-50/80 ring-1 ring-blue-200"
                          : "border-slate-200 bg-slate-50/70 hover:border-slate-300 hover:bg-white"
                      }`}
                    >
                      <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded bg-slate-900">
                        <img
                          src={api.videoThumbnailUrl(v.id)}
                          alt={v.filename}
                          className="h-full w-full object-cover"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = "none";
                          }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold text-slate-800">{v.filename}</div>
                        <div className="mt-1 flex items-center justify-between gap-1">
                          <span className="text-[10px] text-slate-500">
                            {v.total_frames} 幀
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              hasAlert
                                ? "bg-rose-600 text-white"
                                : "bg-emerald-100 text-emerald-700"
                            }`}
                          >
                            {hasAlert ? `ALERT ${v.alert_count}` : "PASS"}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Event Intervals of Active Video */}
            <div className="flex h-60 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
                <h3 className="text-xs font-bold text-slate-800">
                  本片觸發區間 ({sortedEvents.length})
                </h3>
                <span className="text-[10px] text-slate-400">點擊即跳至該事件</span>
              </div>
              <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
                {sortedEvents.map((ev, idx) => {
                  const selected = idx === activeEventIdx;
                  return (
                    <div
                      key={ev.id}
                      onClick={() => {
                        setActiveEventIdx(idx);
                        seekTo(Math.max(0, ev.start_sec - PRE_ROLL_SEC));
                      }}
                      className={`cursor-pointer rounded-md border p-2 transition ${
                        selected
                          ? "border-rose-400 bg-rose-50"
                          : "border-slate-200 bg-slate-50 hover:border-rose-300 hover:bg-rose-50/40"
                      }`}
                    >
                      <div className="flex justify-between font-mono font-semibold text-rose-600">
                        <span>
                          #{idx + 1} · {ev.start_sec.toFixed(1)}s ~ {ev.end_sec.toFixed(1)}s
                        </span>
                        <span>
                          #{ev.start_frame}-{ev.end_frame}
                        </span>
                      </div>
                      <div className="mt-0.5 font-medium text-slate-800">{ev.rule_name}</div>
                      <div className="text-slate-600">{ev.message}</div>
                    </div>
                  );
                })}
                {sortedEvents.length === 0 && (
                  <p className="text-slate-400">本片未觸發任何異常事件。</p>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Player + CanvasOverlay + Timeline */}
          <div className="col-span-8 flex flex-col gap-2 overflow-hidden lg:col-span-9">
            {/* Player Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs shadow-sm">
              <div className="flex items-center gap-3">
                <span className="font-semibold text-slate-800">
                  {videos[currentIdx]?.filename || "請從左側選擇影片"}
                </span>
                <span className="font-mono text-slate-500">
                  {currentTime.toFixed(2)}s / {duration.toFixed(2)}s · Frame{" "}
                  {currentFrameData?.frame_idx ?? 0}
                </span>
                {eventJumpTip && (
                  <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                    {eventJumpTip}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={toggleHighlightMode}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition ${
                    highlightMode
                      ? "bg-amber-500 text-white shadow-sm"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                  title="【時間軸過濾】自動跳過無異常的影片與空白段落，只連播觸發事件前後 ±1.5 秒精華"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{highlightMode ? "僅播異常精華中" : "只看觸發片段 (Highlight)"}</span>
                </button>
                <button
                  onClick={() => setShowBoxes((v) => !v)}
                  className={`flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                    showBoxes
                      ? "border-blue-200 bg-blue-50 text-blue-700"
                      : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>框線</span>
                </button>
                <button
                  onClick={() => setShowRois((v) => !v)}
                  className={`rounded-md border px-2 py-1 font-medium ${
                    showRois
                      ? "border-violet-200 bg-violet-50 text-violet-700"
                      : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
                >
                  <span>ROI</span>
                </button>
                <button
                  onClick={() => setShowRuleOverlays((v) => !v)}
                  className={`rounded-md border px-2 py-1 font-medium ${
                    showRuleOverlays
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-slate-200 bg-slate-50 text-slate-500"
                  }`}
                >
                  <span>規則</span>
                </button>
              </div>
            </div>

            {compatMode && (
              <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] text-blue-800">
                <span>
                  此影片採非 H.264 編碼（如 OpenCV mp4v / avi），已自動切換「相容串流逐幀播放模式」。
                </span>
                <span className="font-mono font-semibold">Frame #{activeFrameIdx}</span>
              </div>
            )}

            {videoLoadError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                影片載入異常：{videoLoadError}
              </div>
            )}

            {/* Video Player + Canvas Container (Key the whole wrapper per video to avoid insertBefore reconciliation issues) */}
            <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-900 shadow-sm">
              {currentVideoId ? (
                <div key={`${currentVideoId}-${compatMode ? "compat" : "native"}`} className="relative max-h-full max-w-full">
                  {compatMode ? (
                    <img
                      src={api.videoFrameUrl(currentVideoId, activeFrameIdx)}
                      alt={videos[currentIdx]?.filename || "Video frame"}
                      onError={() => setVideoLoadError("無法解碼此影片檔案，請確認檔案是否存在")}
                      className="block max-h-[62vh] w-auto select-none"
                    />
                  ) : (
                    <video
                      ref={videoRef}
                      src={api.videoStreamUrl(currentVideoId)}
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const vidEl = e.currentTarget;
                        setDuration(vidEl.duration || 0);
                        if (autoResumeHighlightRef.current && sortedEvents.length > 0) {
                          autoResumeHighlightRef.current = false;
                          const targetSec = Math.max(0, sortedEvents[0].start_sec - 1.5);
                          vidEl.currentTime = targetSec;
                          setCurrentTime(targetSec);
                          vidEl.play().catch(() => {});
                        }
                      }}
                      onPlay={() => {
                        if (highlightMode && playback && sortedEvents.length === 0) {
                          videoRef.current?.pause();
                          switchToNextAlertVideo(true);
                          return;
                        }
                        setIsPlaying(true);
                      }}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => {
                        setIsPlaying(false);
                        if (highlightMode) {
                          switchToNextAlertVideo(true);
                        } else if (videos.length > 1) {
                          switchVideo(1);
                        }
                      }}
                      onError={() => {
                        setCompatMode(true);
                        setVideoLoadError("");
                        const vMeta = videos[currentIdx];
                        const totalF = playback?.total_frames || vMeta?.total_frames || 0;
                        const fpsVal = playback?.fps || vMeta?.fps || 30;
                        if (totalF > 0 && fpsVal > 0) {
                          setDuration(totalF / fpsVal);
                        }
                      }}
                      className="block max-h-[62vh] w-auto"
                    />
                  )}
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

            {/* Event Colored Timeline + Controls */}
            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div
                onClick={(e) => {
                  if (!duration) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  seekTo(ratio * duration);
                }}
                className="relative mb-3 h-4 cursor-pointer overflow-hidden rounded-full bg-slate-200"
                title="紅塊為規則觸發區間，點擊時間軸任意位置可跳轉"
              >
                <div className="pointer-events-none absolute inset-0">
                  {duration > 0 &&
                    sortedEvents.map((ev) => {
                      const leftPct = (ev.start_sec / duration) * 100;
                      const widthPct = Math.max(1.5, ((ev.end_sec - ev.start_sec) / duration) * 100);
                      return (
                        <div
                          key={ev.id}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          title={`${ev.rule_name}: ${ev.message}`}
                          className="absolute inset-y-0 bg-rose-500"
                        />
                      );
                    })}
                </div>
                <div
                  style={{ left: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
                  className="pointer-events-none absolute inset-y-0 w-1 bg-blue-600 shadow"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => switchVideo(-1)}
                    disabled={videos.length <= 1}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                    title="上一部影片 (↑)"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => switchVideo(1)}
                    disabled={videos.length <= 1}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                    title="下一部影片 (↓)"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <button
                    onClick={togglePlay}
                    disabled={!currentVideoId}
                    className="flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700 disabled:opacity-45"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{isPlaying ? "暫停" : "播放"}</span>
                  </button>
                  <button
                    onClick={() => jumpEvent(-1)}
                    disabled={sortedEvents.length === 0}
                    className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                    title="跳至本片上一個規則觸發事件 (P)"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                    <span>上一事件 (P)</span>
                  </button>
                  <button
                    onClick={() => jumpEvent(1)}
                    disabled={sortedEvents.length === 0}
                    className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                    title="跳至本片下一個規則觸發事件 (N)"
                  >
                    <span>下一事件 (N)</span>
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                  {sortedEvents.length > 0 && (
                    <span className="rounded bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-rose-700">
                      {activeEventIdx >= 0 ? `事件 ${activeEventIdx + 1}/${sortedEvents.length}` : `共 ${sortedEvents.length} 個事件`}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <FastForward className="h-3.5 w-3.5" />
                  <span>快捷鍵: ↑/↓ 換片 · N/P 跳事件 · ←/→ 單幀 · Space 播放</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
