import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Flag,
  LayoutGrid,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { CanvasOverlay } from "../components/CanvasOverlay";
import { EvalSweepModal } from "../components/EvalSweepModal";
import { MultiGridWall } from "../components/MultiGridWall";
import { RunCompareModal } from "../components/RunCompareModal";
import { ViewfinderReticles } from "../components/ViewfinderReticles";
import {
  GroundTruthEvent,
  PlaybackFrame,
  RuleMeta,
  RunEvaluationResult,
  RunRecord,
  VideoEvent,
  VideoPlaybackData,
  VideoRecord,
} from "../types";

interface BatchReviewCenterProps {
  selectedRunId: string | null;
  onSelectRunId: (id: string) => void;
  initialVideoId: string | null;
  initialTimeSec?: number | null;
}

const PRE_ROLL_SEC = 0.5;

interface RuleAppearance {
  shortLabel: string;
  dotClass: string;
  barClass: string;
  pillClass: string;
  cardClass: string;
  activeCardClass: string;
  textClass: string;
}

const RULE_APPEARANCE_PRESETS: Record<string, RuleAppearance> = {
  "builtin.roi_zone": {
    shortLabel: "ROI 停留",
    dotClass: "bg-violet-600",
    barClass: "bg-violet-500",
    pillClass: "border-violet-200 bg-violet-50 text-violet-800",
    cardClass: "border-violet-200/90 bg-violet-50/35 hover:border-violet-300",
    activeCardClass: "border-violet-400 bg-violet-50/80 ring-1 ring-violet-300",
    textClass: "text-violet-700",
  },
  "builtin.line_crossing": {
    shortLabel: "人流越線",
    dotClass: "bg-amber-500",
    barClass: "bg-amber-500",
    pillClass: "border-amber-200 bg-amber-50 text-amber-800",
    cardClass: "border-amber-200/90 bg-amber-50/35 hover:border-amber-300",
    activeCardClass: "border-amber-400 bg-amber-50/80 ring-1 ring-amber-300",
    textClass: "text-amber-700",
  },
  "builtin.threshold_filter": {
    shortLabel: "目標防抖",
    dotClass: "bg-sky-600",
    barClass: "bg-sky-500",
    pillClass: "border-sky-200 bg-sky-50 text-sky-800",
    cardClass: "border-sky-200/90 bg-sky-50/35 hover:border-sky-300",
    activeCardClass: "border-sky-400 bg-sky-50/80 ring-1 ring-sky-300",
    textClass: "text-sky-700",
  },
  "builtin.object_relation": {
    shortLabel: "物件配對",
    dotClass: "bg-indigo-600",
    barClass: "bg-indigo-500",
    pillClass: "border-indigo-200 bg-indigo-50 text-indigo-800",
    cardClass: "border-indigo-200/90 bg-indigo-50/35 hover:border-indigo-300",
    activeCardClass: "border-indigo-400 bg-indigo-50/80 ring-1 ring-indigo-300",
    textClass: "text-indigo-700",
  },
  "builtin.littering": {
    shortLabel: "亂丟物品",
    dotClass: "bg-rose-600",
    barClass: "bg-rose-500",
    pillClass: "border-rose-200 bg-rose-50 text-rose-800",
    cardClass: "border-rose-200/90 bg-rose-50/35 hover:border-rose-300",
    activeCardClass: "border-rose-400 bg-rose-50/80 ring-1 ring-rose-300",
    textClass: "text-rose-700",
  },
  "custom.littering": {
    shortLabel: "亂丟物品 (自訂)",
    dotClass: "bg-pink-600",
    barClass: "bg-pink-500",
    pillClass: "border-pink-200 bg-pink-50 text-pink-800",
    cardClass: "border-pink-200/90 bg-pink-50/35 hover:border-pink-300",
    activeCardClass: "border-pink-400 bg-pink-50/80 ring-1 ring-pink-300",
    textClass: "text-pink-700",
  },
  alert: {
    shortLabel: "通用 (全規則)",
    dotClass: "bg-emerald-600",
    barClass: "bg-emerald-600",
    pillClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
    cardClass: "border-emerald-200 bg-emerald-50/40",
    activeCardClass: "border-emerald-400 bg-emerald-50/80",
    textClass: "text-emerald-700",
  },
};

const EXTRA_RULE_PALETTES: Omit<RuleAppearance, "shortLabel">[] = [
  {
    dotClass: "bg-teal-600",
    barClass: "bg-teal-500",
    pillClass: "border-teal-200 bg-teal-50 text-teal-800",
    cardClass: "border-teal-200/90 bg-teal-50/35 hover:border-teal-300",
    activeCardClass: "border-teal-400 bg-teal-50/80 ring-1 ring-teal-300",
    textClass: "text-teal-700",
  },
  {
    dotClass: "bg-fuchsia-600",
    barClass: "bg-fuchsia-500",
    pillClass: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
    cardClass: "border-fuchsia-200/90 bg-fuchsia-50/35 hover:border-fuchsia-300",
    activeCardClass: "border-fuchsia-400 bg-fuchsia-50/80 ring-1 ring-fuchsia-300",
    textClass: "text-fuchsia-700",
  },
  {
    dotClass: "bg-orange-600",
    barClass: "bg-orange-500",
    pillClass: "border-orange-200 bg-orange-50 text-orange-800",
    cardClass: "border-orange-200/90 bg-orange-50/35 hover:border-orange-300",
    activeCardClass: "border-orange-400 bg-orange-50/80 ring-1 ring-orange-300",
    textClass: "text-orange-700",
  },
  {
    dotClass: "bg-cyan-600",
    barClass: "bg-cyan-500",
    pillClass: "border-cyan-200 bg-cyan-50 text-cyan-800",
    cardClass: "border-cyan-200/90 bg-cyan-50/35 hover:border-cyan-300",
    activeCardClass: "border-cyan-400 bg-cyan-50/80 ring-1 ring-cyan-300",
    textClass: "text-cyan-700",
  },
  {
    dotClass: "bg-blue-600",
    barClass: "bg-blue-500",
    pillClass: "border-blue-200 bg-blue-50 text-blue-800",
    cardClass: "border-blue-200/90 bg-blue-50/35 hover:border-blue-300",
    activeCardClass: "border-blue-400 bg-blue-50/80 ring-1 ring-blue-300",
    textClass: "text-blue-700",
  },
  {
    dotClass: "bg-rose-600",
    barClass: "bg-rose-500",
    pillClass: "border-rose-200 bg-rose-50 text-rose-800",
    cardClass: "border-rose-200/90 bg-rose-50/35 hover:border-rose-300",
    activeCardClass: "border-rose-400 bg-rose-50/80 ring-1 ring-rose-300",
    textClass: "text-rose-700",
  },
];

function resolveEventRuleId(ev: VideoEvent): string {
  if (ev.rule_id) return ev.rule_id;
  if (ev.rule_name.includes("ROI")) return "builtin.roi_zone";
  if (ev.rule_name.includes("越線")) return "builtin.line_crossing";
  if (ev.rule_name.includes("防抖")) return "builtin.threshold_filter";
  if (ev.rule_name.includes("配對")) return "builtin.object_relation";
  if (ev.rule_name.includes("亂丟")) return "custom.littering";
  return ev.rule_name;
}

function getRuleAppearance(ruleKey: string, customName?: string): RuleAppearance {
  if (RULE_APPEARANCE_PRESETS[ruleKey]) {
    return RULE_APPEARANCE_PRESETS[ruleKey];
  }
  if (ruleKey.includes("ROI")) return RULE_APPEARANCE_PRESETS["builtin.roi_zone"];
  if (ruleKey.includes("越線")) return RULE_APPEARANCE_PRESETS["builtin.line_crossing"];
  if (ruleKey.includes("防抖")) return RULE_APPEARANCE_PRESETS["builtin.threshold_filter"];
  if (ruleKey.includes("配對")) return RULE_APPEARANCE_PRESETS["builtin.object_relation"];

  // Assign deterministic palette color to each custom/extra rule so lanes remain distinct.
  let hash = 0;
  for (let i = 0; i < ruleKey.length; i++) {
    hash = (hash * 31 + ruleKey.charCodeAt(i)) >>> 0;
  }
  const palette = EXTRA_RULE_PALETTES[hash % EXTRA_RULE_PALETTES.length];
  return {
    shortLabel: customName || ruleKey.replace(/^builtin\.|^custom\./, ""),
    ...palette,
  };
}

export const BatchReviewCenter: React.FC<BatchReviewCenterProps> = ({
  selectedRunId,
  onSelectRunId,
  initialVideoId,
  initialTimeSec = null,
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

  // WBS-B1 / A2 / B2 / B3 states
  const [annotateMode, setAnnotateMode] = useState(false);
  const [gtEvents, setGtEvents] = useState<GroundTruthEvent[]>([]);
  const [gtRuleLabel, setGtRuleLabel] = useState<string>("builtin.roi_zone");
  const [ruleFilter, setRuleFilter] = useState<string>("all");
  const [ruleMetaById, setRuleMetaById] = useState<Record<string, RuleMeta>>({});
  const [evalIou, setEvalIou] = useState<number>(0.5);
  const [evalTol, setEvalTol] = useState<number>(0.0);
  const [gtMarkStart, setGtMarkStart] = useState<number | null>(null);
  const [evaluation, setEvaluation] = useState<RunEvaluationResult | null>(null);
  const [sweepModalOpen, setSweepModalOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);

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
    let cancelled = false;
    api
      .listRules()
      .then((res) => {
        if (cancelled) return;
        const map: Record<string, RuleMeta> = {};
        for (const r of res.rules || []) {
          map[r.rule_id] = r;
        }
        setRuleMetaById(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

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
          if (initialTimeSec != null && initialTimeSec > 0 && currentVideoId === initialVideoId) {
            setCurrentTime(initialTimeSec);
          }
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setVideoLoadError(e instanceof Error ? e.message : String(e));
        }
      });

    api
      .listGroundTruth(currentVideoId)
      .then((r) => {
        if (!cancelled) setGtEvents(r.ground_truth);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentVideoId, initialTimeSec, initialVideoId]);

  const refreshEvaluation = useCallback(
    async (rid: string, iou = evalIou, tol = evalTol) => {
      const ev = await api.evaluateRun(rid, {
        iouThreshold: iou,
        toleranceSec: tol,
      });
      setEvaluation(ev);
      return ev;
    },
    [evalIou, evalTol]
  );

  useEffect(() => {
    if (!selectedRunId) return;
    refreshEvaluation(selectedRunId).catch(() => setEvaluation(null));
  }, [selectedRunId, refreshEvaluation]);

  // WBS-B5: Keep browser URL synced cleanly for deep-linking to run/video/time
  useEffect(() => {
    if (!selectedRunId) return;
    const params = new URLSearchParams(window.location.search);
    params.set("tab", "results");
    params.set("run", selectedRunId);
    if (currentVideoId) params.set("video", currentVideoId);
    if (currentTime > 0.5) params.set("t", currentTime.toFixed(1));
    else params.delete("t");
    window.history.replaceState(null, "", `?${params.toString()}`);
  }, [selectedRunId, currentVideoId, Math.floor(currentTime)]);

  const sortedEvents: VideoEvent[] = useMemo(() => {
    const raw = playback?.events || [];
    return [...raw].sort((a, b) => a.start_sec - b.start_sec || a.start_frame - b.start_frame);
  }, [playback]);

  const visibleEvents = useMemo(() => {
    if (ruleFilter === "all") return sortedEvents;
    return sortedEvents.filter((ev) => resolveEventRuleId(ev) === ruleFilter);
  }, [sortedEvents, ruleFilter]);

  const visibleGtEvents = useMemo(() => {
    if (ruleFilter === "all") return gtEvents;
    return gtEvents.filter((g) => (g.label || "alert") === ruleFilter);
  }, [gtEvents, ruleFilter]);

  const matchByPredId = useMemo(() => {
    const m: Record<string, { tiou: number; method?: string }> = {};
    for (const item of evaluation?.match_details || []) {
      if (item.pred_id) m[item.pred_id] = { tiou: item.tiou, method: item.method };
    }
    return m;
  }, [evaluation]);

  const matchByGtId = useMemo(() => {
    const m: Record<string, { tiou: number; method?: string }> = {};
    for (const item of evaluation?.match_details || []) {
      if (item.gt_id) m[item.gt_id] = { tiou: item.tiou, method: item.method };
    }
    return m;
  }, [evaluation]);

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
      } else if (annotateMode && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setGtMarkStart(currentTime);
        setEventJumpTip(`已設標註起點 ${currentTime.toFixed(1)}s，請按 [O] 設終點`);
      } else if (annotateMode && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (currentVideoId && gtMarkStart !== null) {
          const fps = playback?.fps || 30;
          const s = Math.min(gtMarkStart, currentTime);
          const end = Math.max(gtMarkStart, currentTime);
          api
            .addGroundTruth(currentVideoId, {
              label: gtRuleLabel || "alert",
              start_sec: Number(s.toFixed(2)),
              end_sec: Number(Math.max(s + 0.5, end).toFixed(2)),
              start_frame: Math.round(s * fps),
              end_frame: Math.round(Math.max(s + 0.5, end) * fps),
            })
            .then(async () => {
              const r = await api.listGroundTruth(currentVideoId);
              setGtEvents(r.ground_truth);
              setGtMarkStart(null);
              setEventJumpTip("已儲存真實事件區間 (GT)");
              if (selectedRunId) await refreshEvaluation(selectedRunId);
            })
            .catch(() => {});
        }
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    viewMode,
    switchVideo,
    jumpEvent,
    seekTo,
    togglePlay,
    currentTime,
    playback,
    annotateMode,
    gtMarkStart,
    gtRuleLabel,
    currentVideoId,
    selectedRunId,
    refreshEvaluation,
  ]);

  const gtRuleOptions = useMemo(() => {
    const activeRun = runs.find((r) => r.id === selectedRunId);
    const enabledIds = (activeRun?.config_snapshot?.rules || [])
      .filter((r) => r.enabled)
      .map((r) => r.rule_id);
    const eventIds = sortedEvents.map((ev) => resolveEventRuleId(ev));
    const gtRuleIds = gtEvents.map((g) => g.label || "alert").filter((lbl) => lbl !== "alert");
    const ordered = Array.from(new Set([...enabledIds, ...eventIds, ...gtRuleIds]));
    const base = ordered.length > 0 ? ordered : ["builtin.roi_zone", "builtin.line_crossing"];
    const unique = Array.from(new Set([...base, "alert"]));
    return unique.map((id) => ({
      value: id,
      title: getRuleAppearance(id, ruleMetaById[id]?.name).shortLabel,
    }));
  }, [runs, selectedRunId, sortedEvents, gtEvents, ruleMetaById]);

  // Dynamic timeline tracks: one prediction track per active/triggered rule, plus GT track at the bottom.
  const dynamicRuleTracks = useMemo(() => {
    const baseIds = gtRuleOptions.filter((o) => o.value !== "alert").map((o) => o.value);
    const scopedIds =
      ruleFilter === "all" ? baseIds : baseIds.filter((rid) => rid === ruleFilter);
    const finalIds = scopedIds.length > 0 ? scopedIds : [ruleFilter];
    return finalIds.map((ruleId) => {
      const appearance = getRuleAppearance(ruleId, ruleMetaById[ruleId]?.name);
      const events = visibleEvents.filter((ev) => resolveEventRuleId(ev) === ruleId);
      return { ruleId, appearance, events };
    });
  }, [gtRuleOptions, ruleFilter, visibleEvents, ruleMetaById]);

  const sortedTimelineGtEvents = useMemo(() => {
    // Render longer GT intervals underneath shorter/instant GTs so stacked GTs stay clickable/visible.
    return [...visibleGtEvents].sort(
      (a, b) => (b.end_sec - b.start_sec) - (a.end_sec - a.start_sec)
    );
  }, [visibleGtEvents]);

  useEffect(() => {
    if (gtRuleOptions.length > 0 && !gtRuleOptions.some((o) => o.value === gtRuleLabel)) {
      setGtRuleLabel(gtRuleOptions[0].value);
    }
    if (
      ruleFilter !== "all" &&
      !gtRuleOptions.some((o) => o.value !== "alert" && o.value === ruleFilter)
    ) {
      setRuleFilter("all");
    }
  }, [gtRuleOptions, gtRuleLabel, ruleFilter]);

  const handleMarkGtBoundary = async (kind: "in" | "out" | "instant") => {
    if (!currentVideoId) return;
    if (kind === "in") {
      setGtMarkStart(currentTime);
      setEventJumpTip(`已設起點 ${currentTime.toFixed(1)}s，移動時間軸後點「設終點 [O]」`);
      return;
    }
    const fps = playback?.fps || 30;
    const s =
      kind === "instant"
        ? Math.max(0, currentTime - 0.5)
        : Math.min(gtMarkStart ?? Math.max(0, currentTime - 2.0), currentTime);
    const e =
      kind === "instant"
        ? Math.max(s + 0.5, currentTime + 0.5)
        : Math.max(s + 0.5, Math.max(gtMarkStart ?? Math.max(0, currentTime - 2.0), currentTime));
    await api.addGroundTruth(currentVideoId, {
      label: gtRuleLabel || "alert",
      start_sec: Number(s.toFixed(2)),
      end_sec: Number(e.toFixed(2)),
      start_frame: Math.round(s * fps),
      end_frame: Math.round(e * fps),
    });
    const r = await api.listGroundTruth(currentVideoId);
    setGtEvents(r.ground_truth);
    setGtMarkStart(null);
    setEventJumpTip(kind === "instant" ? "已標記此刻瞬間事件 (GT)" : "已新增真實標註 (GT)");
    if (selectedRunId) {
      await refreshEvaluation(selectedRunId);
    }
  };

  const handleEvaluate = async (iouOverride?: number, tolOverride?: number) => {
    if (!selectedRunId) return;
    const ev = await refreshEvaluation(selectedRunId, iouOverride, tolOverride);
    const ruleSummary = ev.per_rule
      ? Object.entries(ev.per_rule)
          .map(
            ([rid, rs]) =>
              `${getRuleAppearance(rid).shortLabel}: P ${(rs.precision * 100).toFixed(0)}%/R ${(
                rs.recall * 100
              ).toFixed(0)}% (TP=${rs.tp},FP=${rs.fp},FN=${rs.fn})`
          )
          .join(" | ")
      : "";
    setBannerMsg(
      `區間重疊評估 (tIoU≥${ev.iou_threshold}, ±${ev.tolerance_sec}s)：Precision ${(ev.precision * 100).toFixed(
        1
      )}% · Recall ${(ev.recall * 100).toFixed(1)}% · F1 ${(ev.f1 * 100).toFixed(1)}%` +
        (ev.mean_tiou ? ` · 平均重疊 ${ev.mean_tiou.toFixed(2)}` : "") +
        (ruleSummary ? ` · ${ruleSummary}` : "")
    );
  };

  const activeRunObj = useMemo(
    () => runs.find((r) => r.id === selectedRunId) || null,
    [runs, selectedRunId]
  );
  const parentRunId = useMemo(() => {
    const p =
      (activeRunObj?.summary?.parent_run_id as string | undefined) ||
      (activeRunObj?.config_snapshot as Record<string, unknown> | undefined)?.parent_run_id;
    return typeof p === "string" && runs.some((r) => r.id === p) ? p : null;
  }, [activeRunObj, runs]);

  const handleExportGtJson = async () => {
    if (!selectedRunId) return;
    const data = await api.exportRunGt(selectedRunId);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `run_${selectedRunId.slice(0, 6)}_gt.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBannerMsg(`已匯出 ${data.count} 筆 Ground Truth 標註 JSON`);
  };

  const handleImportGtFile = async (file: File | null) => {
    if (!file || !selectedRunId) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        items?: { filename: string; label?: string; start_sec: number; end_sec: number; note?: string }[];
        clips?: { filename: string; gts?: { label?: string; start_sec: number; end_sec: number; note?: string }[] }[];
      };
      const items = parsed.items
        ? parsed.items
        : (parsed.clips || []).flatMap((c) =>
            (c.gts || []).map((g) => ({
              filename: c.filename,
              label: g.label || "alert",
              start_sec: g.start_sec,
              end_sec: g.end_sec,
              note: g.note || "",
            }))
          );
      if (items.length === 0) {
        setBannerMsg("JSON 中沒有可匯入的 GT 標註項目");
        return;
      }
      const res = await api.importRunGt(selectedRunId, { items, replace_existing: false });
      if (currentVideoId) {
        setGtEvents((await api.listGroundTruth(currentVideoId)).ground_truth);
      }
      await refreshEvaluation(selectedRunId);
      setBannerMsg(`已匯入 ${res.imported} 筆 GT 標註（略過 ${res.skipped} 筆不符檔名）`);
    } catch (e) {
      setBannerMsg(e instanceof Error ? `匯入 GT 失敗：${e.message}` : "匯入 GT 失敗");
    }
  };

  const handleRecompute = async (
    override?:
      | { ruleId: string; params: Record<string, unknown> }
      | { ruleId: string; params: Record<string, unknown> }[]
  ) => {
    if (!selectedRunId) return;
    setRecomputing(true);
    setBannerMsg("");
    try {
      const payload = Array.isArray(override)
        ? {
            overrides: override.map((it) => ({ rule_id: it.ruleId, params: it.params })),
            sync_project: true,
          }
        : override
        ? { rule_id: override.ruleId, params: override.params, sync_project: true }
        : undefined;
      const res = await api.recomputeRun(selectedRunId, payload);
      const nextRunId = res.run?.id || selectedRunId;
      await loadRuns();
      onSelectRunId(nextRunId);
      await loadVideos(nextRunId, onlyAlerts);
      await refreshEvaluation(nextRunId);
      setBannerMsg(
        `已保留原批次 #${selectedRunId.slice(0, 6)} 不可變快照，並建立重算新版本 #${nextRunId.slice(0, 6)}！最新事件數：${res.total_alerts}（可點擊「對比」檢視差異）`
      );
    } catch (e) {
      setBannerMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setRecomputing(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3.5 p-4" translate="no">
      {/* Shared Top Control Ribbon */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-semibold text-zinc-500">批次</span>
          <select
            value={selectedRunId || ""}
            onChange={(e) => onSelectRunId(e.target.value)}
            className="rounded-full border border-zinc-200/90 bg-zinc-50/80 px-3 py-1.5 font-mono text-[11px] text-zinc-800 transition focus:border-indigo-400 focus:bg-white focus:outline-none"
          >
            {runs.length === 0 && <option value="">尚無執行紀錄</option>}
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                #{r.id.slice(0, 6)} · {r.started_at.slice(0, 19).replace("T", " ")} · {r.mode} · {r.status}
              </option>
            ))}
          </select>

          <button
            onClick={() => setOnlyAlerts((v) => !v)}
            title="【影片清單過濾】隱藏正常影片，左側清單／封面牆僅顯示有觸發事件的影片"
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              onlyAlerts
                ? "border-rose-200 bg-rose-500/10 text-rose-700"
                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${onlyAlerts ? "bg-rose-500" : "bg-zinc-400"}`}
            />
            <span>{onlyAlerts ? "僅異常影片" : "只看異常影片"}</span>
          </button>

          <span className="rounded-full bg-zinc-100/90 px-3 py-1 font-mono text-[11px] font-medium tabular-nums text-zinc-600">
            {stats.totalVideos} 部 · {stats.alertVideos} 異常 · {stats.totalAlerts} 事件
          </span>

          {parentRunId && (
            <button
              type="button"
              onClick={() => setCompareModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50/70 px-2.5 py-1 font-mono text-[10px] font-semibold text-violet-700 hover:bg-violet-100"
              title="點擊直接與重算前的原始 Run A 對比差異"
            >
              <span>衍生自 #{parentRunId.slice(0, 6)} · 對比原版 →</span>
            </button>
          )}

          {evaluation && evaluation.gt_count > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-full border border-emerald-200 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-emerald-800">
                總計 P {(evaluation.precision * 100).toFixed(0)}% · R {(evaluation.recall * 100).toFixed(0)}% · F1{" "}
                {(evaluation.f1 * 100).toFixed(0)}%
              </span>
              {evaluation.per_rule &&
                Object.entries(evaluation.per_rule).map(([rid, rs]) => {
                  const app = getRuleAppearance(rid);
                  return (
                    <span
                      key={rid}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${app.pillClass}`}
                      title={`TP=${rs.tp}, FP=${rs.fp}, FN=${rs.fn}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${app.dotClass}`} />
                      <span>
                        {app.shortLabel}: P {(rs.precision * 100).toFixed(0)}%/R {(rs.recall * 100).toFixed(0)}%
                      </span>
                    </span>
                  );
                })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-full border border-zinc-200/80 bg-zinc-100/80 p-0.5 text-xs">
            <button
              onClick={() => setViewMode("split")}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                viewMode === "split"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <SplitSquareHorizontal className="h-3.5 w-3.5 text-indigo-600" />
              <span>檢閱</span>
            </button>
            <button
              onClick={() => setViewMode("wall")}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition ${
                viewMode === "wall"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5 text-indigo-600" />
              <span>多宮格/封面</span>
            </button>
          </div>

          <button
            onClick={() => setSweepModalOpen(true)}
            disabled={!selectedRunId}
            className="flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100/70 disabled:opacity-45"
            title="快取掃描多組參數並繪製 PR 曲線與加速倍率"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>PR 曲線調參</span>
          </button>

          <button
            onClick={() => setCompareModalOpen(true)}
            disabled={runs.length < 1}
            className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-45"
            title="並排比對兩個 Run 的設定與事件差異"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            <span>對比</span>
          </button>

          <button
            onClick={() => handleRecompute()}
            disabled={!selectedRunId || recomputing}
            className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-zinc-800 disabled:opacity-45"
            title="修改規則參數後不用重跑 YOLO，直接讀取快取秒速重新判定所有影片"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recomputing ? "animate-spin" : ""}`} />
            <span>{recomputing ? "重算中..." : "邏輯重算"}</span>
          </button>

          {selectedRunId && (
            <a
              href={api.exportRunCsvUrl(selectedRunId)}
              className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>CSV</span>
            </a>
          )}
        </div>
      </div>

      {bannerMsg && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-2 text-xs font-medium text-indigo-900">
          {bannerMsg}
        </div>
      )}

      {/* Main Workspace */}
      {!selectedRunId ? (
        <div className="studio-panel flex flex-1 items-center justify-center border-dashed text-sm text-zinc-500">
          尚無執行批次，請先到「場景與規則」建立或執行一次辨識任務。
        </div>
      ) : viewMode === "wall" ? (
        <MultiGridWall
          videos={videos}
          onlyAlerts={onlyAlerts}
          onSelectVideo={(vid) => {
            setCurrentVideoId(vid);
            setViewMode("split");
          }}
        />
      ) : (
        /* Unified Split Reviewer: Left Thumbnail Video List + Right Cinema Stage */
        <div className="grid flex-1 grid-cols-12 gap-4 overflow-hidden">
          {/* Left Column: Batch Video List + Event Intervals */}
          <div className="col-span-4 flex flex-col gap-3.5 overflow-hidden lg:col-span-3">
            {/* Video List with Thumbnails */}
            <div className="studio-panel flex flex-1 flex-col overflow-hidden p-3.5">
              <div className="mb-2.5 flex items-center justify-between border-b border-zinc-100 pb-2">
                <h3 className="text-xs font-bold tracking-tight text-zinc-900">
                  影片清單 ({videos.length})
                </h3>
                <span className="text-[11px] text-zinc-400">點擊切換</span>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {videos.length === 0 && (
                  <p className="py-6 text-center text-xs text-zinc-400">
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
                      className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-2 text-xs transition ${
                        active
                          ? "border-indigo-500/80 bg-indigo-50/60 shadow-xs"
                          : "border-zinc-200/70 bg-zinc-50/40 hover:border-zinc-300 hover:bg-white"
                      }`}
                    >
                      <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-[#0B0F17]">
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
                        <div className="truncate font-semibold text-zinc-900">{v.filename}</div>
                        <div className="mt-1.5 flex items-center justify-between gap-1">
                          <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                            {v.total_frames} 幀
                          </span>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              hasAlert
                                ? "bg-rose-500/10 text-rose-700"
                                : "bg-emerald-500/10 text-emerald-700"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                hasAlert ? "bg-rose-500" : "bg-emerald-500"
                              }`}
                            />
                            <span>{hasAlert ? `異常 ${v.alert_count}` : "正常"}</span>
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Event & Ground Truth Annotation Panel */}
            <div className="studio-panel flex h-80 flex-col overflow-hidden p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-100 pb-2">
                <h3 className="text-xs font-bold tracking-tight text-zinc-900">
                  {annotateMode ? `真實標註 (${visibleGtEvents.length})` : `觸發區間 (${visibleEvents.length})`}
                </h3>
                {annotateMode ? (
                  <div className="flex items-center gap-1">
                    <select
                      value={`${evalIou}:${evalTol}`}
                      onChange={async (e) => {
                        const [iouStr, tolStr] = e.target.value.split(":");
                        const nextIou = Number(iouStr);
                        const nextTol = Number(tolStr);
                        setEvalIou(nextIou);
                        setEvalTol(nextTol);
                        await handleEvaluate(nextIou, nextTol);
                      }}
                      title="選擇學術 tIoU 重疊與容許誤差門檻"
                      className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-700"
                    >
                      <option value="0.5:0">嚴謹 0.5/0s</option>
                      <option value="0.3:0">標準 0.3/0s</option>
                      <option value="0.1:0.5">寬容 0.1/0.5s</option>
                    </select>
                    <button
                      onClick={() => handleEvaluate()}
                      className="rounded-full bg-emerald-600 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-700"
                    >
                      計算 P/R/F1
                    </button>
                  </div>
                ) : (
                  <span className="text-[11px] text-zinc-400">分色顯示 · 點擊跳轉</span>
                )}
              </div>

              {/* Quick Rule Filter Strip (isolate ROI vs Line Crossing visually) */}
              <div className="mb-2 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setRuleFilter("all")}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                    ruleFilter === "all"
                      ? "bg-zinc-900 text-white"
                      : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                  }`}
                >
                  全部
                </button>
                {gtRuleOptions
                  .filter((o) => o.value !== "alert")
                  .map((opt) => {
                    const app = getRuleAppearance(opt.value, ruleMetaById[opt.value]?.name);
                    const active = ruleFilter === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          setRuleFilter(opt.value);
                          if (annotateMode) setGtRuleLabel(opt.value);
                        }}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                          active
                            ? "bg-zinc-900 text-white"
                            : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                        }`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${app.dotClass}`} />
                        <span>{opt.title}</span>
                      </button>
                    );
                  })}
              </div>

              {annotateMode ? (
                <div className="flex flex-1 flex-col gap-2 overflow-hidden">
                  {/* Rule type selector so ROI & Line Crossing GTs can coexist */}
                  <div className="flex flex-wrap items-center gap-1">
                    {gtRuleOptions.map((opt) => {
                      const active = gtRuleLabel === opt.value;
                      const app = getRuleAppearance(opt.value, ruleMetaById[opt.value]?.name);
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setGtRuleLabel(opt.value)}
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                            active
                              ? `${app.dotClass} text-white`
                              : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                          }`}
                        >
                          標記：{opt.title}
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <button
                      onClick={() => handleMarkGtBoundary("in")}
                      className="flex-1 rounded-full border border-zinc-200 bg-zinc-50 py-1 font-semibold text-zinc-800 hover:bg-zinc-100"
                    >
                      {gtMarkStart !== null ? `起點 ${gtMarkStart.toFixed(1)}s` : "設起點 [I]"}
                    </button>
                    <button
                      onClick={() => handleMarkGtBoundary("out")}
                      className="flex-1 rounded-full bg-zinc-900 py-1 font-semibold text-white hover:bg-zinc-800"
                    >
                      設終點儲存 [O]
                    </button>
                    <button
                      onClick={() => handleMarkGtBoundary("instant")}
                      title="一鍵記錄目前時間點前後 ±0.5s（適合越線瞬間）"
                      className="w-full rounded-full border border-amber-300 bg-amber-50 py-1 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      ＋ 一鍵標記此刻瞬間 (±0.5s)
                    </button>
                    <div className="flex w-full gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={handleExportGtJson}
                        className="flex-1 rounded-full border border-zinc-200 bg-white py-1 text-[10px] font-medium text-zinc-700 hover:bg-zinc-50"
                        title="將本批次 GT 匯出為可攜式 JSON（支援跨電腦重現）"
                      >
                        匯出 GT JSON
                      </button>
                      <label className="flex-1 cursor-pointer rounded-full border border-zinc-200 bg-white py-1 text-center text-[10px] font-medium text-zinc-700 hover:bg-zinc-50">
                        匯入 GT JSON
                        <input
                          type="file"
                          accept=".json,application/json"
                          className="hidden"
                          onChange={(e) => {
                            handleImportGtFile(e.target.files?.[0] || null);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
                    {visibleGtEvents.map((g, gi) => {
                      const isFn = evaluation?.fn_gt_ids?.includes(g.id);
                      const md = matchByGtId[g.id];
                      const app = getRuleAppearance(g.label || "alert", ruleMetaById[g.label || ""]?.name);
                      return (
                        <div
                          key={g.id}
                          onClick={() => seekTo(Math.max(0, g.start_sec - 0.3))}
                          className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 ${
                            isFn ? "border-rose-300 bg-rose-50/60" : app.cardClass
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 font-mono font-semibold text-zinc-800">
                              <span className={`h-2 w-2 shrink-0 rounded-full ${app.dotClass}`} />
                              <span>
                                #{gi + 1} · {g.start_sec.toFixed(1)}s~{g.end_sec.toFixed(1)}s
                              </span>
                              <select
                                value={g.label || "alert"}
                                onClick={(e) => e.stopPropagation()}
                                onChange={async (e) => {
                                  e.stopPropagation();
                                  await api.updateGroundTruth(g.id, { label: e.target.value });
                                  if (currentVideoId) {
                                    setGtEvents((await api.listGroundTruth(currentVideoId)).ground_truth);
                                  }
                                  if (selectedRunId) await refreshEvaluation(selectedRunId);
                                }}
                                className="rounded border border-zinc-200 bg-white px-1 py-0.5 font-sans text-[10px] font-medium text-zinc-700"
                              >
                                {gtRuleOptions.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.title}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="mt-0.5 pl-3.5 text-[10px] text-zinc-500">
                              {isFn
                                ? `FN 漏報（未達 tIoU≥${evaluation?.iou_threshold} 或未觸發）`
                                : md
                                ? md.method === "spotting"
                                  ? "✓ TP 越線命中"
                                  : `✓ TP 重疊 tIoU=${md.tiou.toFixed(2)}`
                                : "已標註"}
                            </div>
                          </div>
                          <button
                            onClick={async (e) => {
                              e.stopPropagation();
                              await api.deleteGroundTruth(g.id);
                              if (currentVideoId) {
                                setGtEvents((await api.listGroundTruth(currentVideoId)).ground_truth);
                              }
                              if (selectedRunId) await refreshEvaluation(selectedRunId);
                            }}
                            className="text-zinc-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    {visibleGtEvents.length === 0 && (
                      <p className="py-3 text-center text-zinc-400">
                        播放到事件起終點按 [I] 與 [O] 標註真實事件。
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
                  {visibleEvents.map((ev, idx) => {
                    const selected = idx === activeEventIdx;
                    const isTp = evaluation?.tp_pred_ids?.includes(ev.id);
                    const isFp = evaluation?.fp_pred_ids?.includes(ev.id);
                    const md = matchByPredId[ev.id];
                    const rid = resolveEventRuleId(ev);
                    const app = getRuleAppearance(rid, ruleMetaById[rid]?.name);
                    return (
                      <div
                        key={ev.id}
                        onClick={() => {
                          setActiveEventIdx(idx);
                          seekTo(Math.max(0, ev.start_sec - PRE_ROLL_SEC));
                        }}
                        className={`cursor-pointer rounded-xl border p-2.5 transition ${
                          selected ? app.activeCardClass : app.cardClass
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono font-semibold tabular-nums">
                          <span className={`inline-flex items-center gap-1.5 ${app.textClass}`}>
                            <span className={`h-2 w-2 rounded-full ${app.dotClass}`} />
                            <span>
                              #{idx + 1} · {ev.start_sec.toFixed(1)}s ~ {ev.end_sec.toFixed(1)}s
                            </span>
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                              isTp
                                ? "bg-emerald-100 text-emerald-700"
                                : isFp
                                ? "bg-rose-100 text-rose-700"
                                : "bg-zinc-100 text-zinc-500"
                            }`}
                          >
                            {isTp
                              ? md?.method === "spotting"
                                ? "TP ✓"
                                : `TP · ${md ? md.tiou.toFixed(2) : ""}`
                              : isFp
                              ? "FP ✗"
                              : `#${ev.start_frame}-${ev.end_frame}`}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${app.pillClass}`}>
                            {app.shortLabel}
                          </span>
                          <span className="truncate font-semibold text-zinc-900">{ev.rule_name}</span>
                        </div>
                        <div className="mt-0.5 truncate text-zinc-600">{ev.message}</div>
                      </div>
                    );
                  })}
                  {visibleEvents.length === 0 && (
                    <p className="py-4 text-center text-zinc-400">此分類下無觸發事件。</p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Player + CanvasOverlay + Timeline */}
          <div className="col-span-8 flex flex-col gap-3 overflow-hidden lg:col-span-9">
            {/* Player Header Bar */}
            <div className="studio-panel flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
              <div className="flex items-center gap-3">
                <span className="max-w-[280px] truncate font-semibold text-zinc-900" title={videos[currentIdx]?.filename}>
                  {videos[currentIdx]?.filename || "請從左側選擇影片"}
                </span>
                <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                  {currentTime.toFixed(2)}s / {duration.toFixed(2)}s · #{currentFrameData?.frame_idx ?? 0}
                </span>
                {eventJumpTip && (
                  <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                    {eventJumpTip}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setAnnotateMode((v) => !v)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    annotateMode
                      ? "border-emerald-300 bg-emerald-500/10 text-emerald-700"
                      : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                  }`}
                  title="開啟真實事件標註模式（快捷鍵 I 設起點 / O 設終點），可計算 Precision / Recall"
                >
                  <Flag className="h-3 w-3" />
                  <span>{annotateMode ? "標註模式中" : "標註 GT"}</span>
                </button>
                <button
                  onClick={toggleHighlightMode}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    highlightMode
                      ? "bg-amber-500 text-white shadow-xs"
                      : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                  }`}
                  title="【時間軸過濾】自動跳過無異常的影片與空白段落，只連播觸發事件前後 ±1.5 秒精華"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{highlightMode ? "僅播異常精華中" : "只看觸發片段"}</span>
                </button>
                {currentVideoId && (
                  <a
                    href={api.exportAnnotatedVideoUrl(currentVideoId)}
                    title="匯出含偵測框、ROI 與規則疊加的 MP4 影片"
                    className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50"
                  >
                    <Download className="h-3 w-3" />
                    <span>匯出 MP4</span>
                  </a>
                )}
                <button
                  onClick={() => setShowBoxes((v) => !v)}
                  className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    showBoxes
                      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                      : "border-zinc-200 bg-white text-zinc-500"
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>框線</span>
                </button>
                <button
                  onClick={() => setShowRois((v) => !v)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    showRois
                      ? "border-violet-200 bg-violet-50 text-violet-700"
                      : "border-zinc-200 bg-white text-zinc-500"
                  }`}
                >
                  <span>ROI</span>
                </button>
                <button
                  onClick={() => setShowRuleOverlays((v) => !v)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    showRuleOverlays
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : "border-zinc-200 bg-white text-zinc-500"
                  }`}
                >
                  <span>規則</span>
                </button>
              </div>
            </div>

            {compatMode && (
              <div className="flex items-center justify-between rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3.5 py-1.5 text-[11px] text-indigo-900">
                <span>
                  此影片採非 H.264 編碼，已自動切換「相容串流逐幀播放模式」。
                </span>
                <span className="font-mono font-semibold tabular-nums">Frame #{activeFrameIdx}</span>
              </div>
            )}

            {videoLoadError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
                影片載入異常：{videoLoadError}
              </div>
            )}

            {/* Obsidian Cinema Video Stage */}
            <div className="studio-stage flex flex-1 items-center justify-center">
              <ViewfinderReticles label={compatMode ? "COMPAT STREAM · HUD" : "REVIEW STAGE · HUD"} />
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
                <div className="text-xs text-zinc-400">無可播放影片</div>
              )}
            </div>

            {/* Dynamic Multi-Rule Swimlane Timeline + Tactile Controls */}
            <div className="studio-panel p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-500">
                <div className="flex flex-wrap items-center gap-2 font-medium">
                  <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 font-semibold text-zinc-700">
                    <span>動態 {dynamicRuleTracks.length + 1} 軌時間軸</span>
                    <span className="font-mono text-zinc-500">
                      ({dynamicRuleTracks.length} 規則 + 1 GT)
                    </span>
                  </span>
                  {ruleFilter !== "all" && (
                    <button
                      type="button"
                      onClick={() => setRuleFilter("all")}
                      className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700 transition hover:bg-indigo-100"
                      title="點擊還原顯示全部規則軌道"
                    >
                      <span>
                        僅看：{getRuleAppearance(ruleFilter, ruleMetaById[ruleFilter]?.name).shortLabel}
                      </span>
                      <span>✕ 顯示全部</span>
                    </button>
                  )}
                  <span className="hidden items-center gap-1 text-zinc-400 sm:inline-flex">
                    <span>紅框＝FP/FN · 點擊左側軌名可篩選</span>
                  </span>
                </div>
                <span className="font-mono">點擊時間軌任一處可跳轉</span>
              </div>

              <div className="mb-3 flex items-stretch rounded-xl border border-zinc-200/80 bg-zinc-100/90 px-2.5">
                {/* Left fixed-height labels aligned 1:1 with right swimlanes */}
                <div className="w-36 shrink-0 select-none space-y-1.5 border-r border-zinc-200/70 py-1.5 pr-2.5 sm:w-44">
                  {dynamicRuleTracks.map((track, trackIdx) => {
                    const isFiltered = ruleFilter === track.ruleId;
                    return (
                      <button
                        key={track.ruleId}
                        type="button"
                        onClick={() =>
                          setRuleFilter((prev) => (prev === track.ruleId ? "all" : track.ruleId))
                        }
                        title={`${track.appearance.shortLabel} (${track.ruleId}) — 點擊${
                          isFiltered ? "還原全部軌道" : "單獨檢視此規則"
                        }`}
                        className={`flex h-4 w-full items-center justify-between gap-1.5 rounded px-1 text-left text-[10px] transition ${
                          isFiltered
                            ? "bg-white font-semibold text-zinc-950 shadow-sm ring-1 ring-zinc-300"
                            : "font-medium text-zinc-700 hover:bg-white/70"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`h-2 w-2 shrink-0 rounded-full ${track.appearance.dotClass}`}
                          />
                          <span className="truncate">
                            軌道{trackIdx + 1}：{track.appearance.shortLabel}
                          </span>
                        </span>
                        <span
                          className={`shrink-0 font-mono text-[9px] tabular-nums ${
                            track.events.length > 0 ? "text-zinc-600" : "text-zinc-400"
                          }`}
                        >
                          {track.events.length}
                        </span>
                      </button>
                    );
                  })}

                  <div
                    className="flex h-4 w-full items-center justify-between gap-1.5 px-1 text-[10px] font-medium text-zinc-600"
                    title="GT 真實標註對照（紅框＝FN 漏報 · 顏色對應上方規則）"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-sm bg-emerald-600" />
                      <span className="truncate">
                        軌道{dynamicRuleTracks.length + 1}：GT 真實標註
                      </span>
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[9px] tabular-nums ${
                        visibleGtEvents.length > 0 ? "text-zinc-600" : "text-zinc-400"
                      }`}
                    >
                      {visibleGtEvents.length}
                    </span>
                  </div>
                </div>

                {/* Right clickable timeline tracks (no inner horizontal padding so 0..100% aligns with click rect) */}
                <div className="flex-1 pl-2.5">
                  <div
                    onClick={(e) => {
                      if (!duration) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                      seekTo(ratio * duration);
                    }}
                    className="relative w-full cursor-pointer space-y-1.5 py-1.5"
                    title="點擊時間軌任一處可跳轉時間"
                  >
                    {dynamicRuleTracks.map((track) => (
                      <div key={track.ruleId} className="flex h-4 items-center">
                        <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                          {duration > 0 &&
                            track.events.map((ev) => {
                              const leftPct = (ev.start_sec / duration) * 100;
                              const isPointEvent =
                                track.ruleId === "builtin.line_crossing" ||
                                ev.end_sec - ev.start_sec < 0.15;
                              const isTp = evaluation?.tp_pred_ids?.includes(ev.id);
                              const isFp = evaluation?.fp_pred_ids?.includes(ev.id);
                              const md = matchByPredId[ev.id];
                              const timeLabel = isPointEvent
                                ? `${ev.start_sec.toFixed(1)}s`
                                : `${ev.start_sec.toFixed(1)}s~${ev.end_sec.toFixed(1)}s`;
                              const evalLabel = md
                                ? md.method === "spotting"
                                  ? "✓ TP"
                                  : `✓ TP (tIoU=${md.tiou.toFixed(2)})`
                                : isTp
                                ? "✓ TP"
                                : isFp
                                ? isPointEvent
                                  ? "✗ FP"
                                  : "✗ FP (未達 tIoU)"
                                : "";

                              return (
                                <div
                                  key={ev.id}
                                  style={
                                    isPointEvent
                                      ? { left: `${leftPct}%`, width: "6px", transform: "translateX(-3px)" }
                                      : {
                                          left: `${leftPct}%`,
                                          width: `${Math.max(
                                            1.2,
                                            ((ev.end_sec - ev.start_sec) / duration) * 100
                                          )}%`,
                                        }
                                  }
                                  title={`${track.appearance.shortLabel} (${timeLabel}): ${ev.message} ${evalLabel}`}
                                  className={`absolute inset-y-0 ${
                                    isPointEvent ? "rounded-sm" : "rounded-full"
                                  } ${track.appearance.barClass} ${
                                    isFp ? "opacity-55 ring-1 ring-rose-600" : "opacity-95"
                                  }`}
                                />
                              );
                            })}
                        </div>
                      </div>
                    ))}

                    {/* Ground Truth annotations (color-matched by rule label) */}
                    <div className="flex h-4 items-center">
                      <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-zinc-200/70">
                        {duration > 0 &&
                          sortedTimelineGtEvents.map((g, gi) => {
                            const leftPct = (g.start_sec / duration) * 100;
                            const widthPct = Math.max(
                              1.4,
                              ((g.end_sec - g.start_sec) / duration) * 100
                            );
                            const isFn = evaluation?.fn_gt_ids?.includes(g.id);
                            const md = matchByGtId[g.id];
                            const app = getRuleAppearance(
                              g.label || "alert",
                              ruleMetaById[g.label || ""]?.name
                            );
                            return (
                              <div
                                key={g.id}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `${widthPct}%`,
                                  zIndex: gi + 1,
                                }}
                                title={`GT [${app.shortLabel}] ${g.start_sec.toFixed(1)}s~${g.end_sec.toFixed(
                                  1
                                )}s ${isFn ? "✗ FN 漏報" : md ? `✓ TP (${md.tiou.toFixed(2)})` : ""}`}
                                className={`absolute inset-y-0 rounded-full ${app.barClass} ${
                                  isFn ? "opacity-45 ring-2 ring-rose-500" : "opacity-90"
                                }`}
                              />
                            );
                          })}
                      </div>
                    </div>

                    {/* Vertical Playhead */}
                    <div
                      style={{ left: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
                      className="pointer-events-none absolute inset-y-1 z-20 w-0.5 bg-zinc-900 shadow"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => switchVideo(-1)}
                    disabled={videos.length <= 1}
                    className="rounded-full border border-zinc-200 bg-white p-1.5 text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-40"
                    title="上一部影片 (↑)"
                  >
                    <ChevronUp className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => switchVideo(1)}
                    disabled={videos.length <= 1}
                    className="rounded-full border border-zinc-200 bg-white p-1.5 text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-40"
                    title="下一部影片 (↓)"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </button>
                  <button
                    onClick={togglePlay}
                    disabled={!currentVideoId}
                    className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-1.5 font-semibold text-white shadow-xs transition hover:bg-zinc-800 disabled:opacity-40"
                  >
                    {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{isPlaying ? "暫停" : "播放"}</span>
                  </button>
                  <button
                    onClick={() => jumpEvent(-1)}
                    disabled={sortedEvents.length === 0}
                    className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-40"
                    title="跳至本片上一個規則觸發事件 (P)"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                    <span>上一事件</span>
                  </button>
                  <button
                    onClick={() => jumpEvent(1)}
                    disabled={sortedEvents.length === 0}
                    className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-40"
                    title="跳至本片下一個規則觸發事件 (N)"
                  >
                    <span>下一事件</span>
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                  {sortedEvents.length > 0 && (
                    <span className="rounded-full bg-rose-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums text-rose-700">
                      {activeEventIdx >= 0 ? `${activeEventIdx + 1}/${sortedEvents.length}` : `${sortedEvents.length} 事件`}
                    </span>
                  )}
                </div>

                <div className="hidden items-center gap-2 font-mono text-[11px] text-zinc-400 xl:flex">
                  {evaluation && evaluation.gt_count > 0 && (
                    <span className="flex items-center gap-1.5 text-[10px]">
                      <BookmarkCheck className="h-3 w-3 text-emerald-600" /> tIoU≥{evalIou} · ±{evalTol}s
                    </span>
                  )}
                  <span>↑/↓ 換片 · N/P 事件 · I/O 標註 · Space 播放</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {sweepModalOpen && selectedRunId && (
        <EvalSweepModal
          runId={selectedRunId}
          initialIouThreshold={evalIou}
          initialToleranceSec={evalTol}
          onClose={() => setSweepModalOpen(false)}
          onApplyParams={async (ruleId, params) => {
            await handleRecompute({ ruleId, params });
          }}
          onApplyAllParams={async (items) => {
            await handleRecompute(items);
          }}
        />
      )}

      {compareModalOpen && (
        <RunCompareModal
          runs={runs}
          defaultRunA={parentRunId || selectedRunId || ""}
          defaultRunB={parentRunId && selectedRunId ? selectedRunId : undefined}
          onClose={() => setCompareModalOpen(false)}
          onJumpToVideo={(rid, vid) => {
            onSelectRunId(rid);
            setCurrentVideoId(vid);
            setViewMode("split");
          }}
        />
      )}
    </div>
  );
};
