import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Camera,
  ChevronLeft,
  ChevronRight,
  Columns,
  Crosshair,
  Download,
  Film,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Pause,
  Play,
  Plus,
  Scan,
  Search,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
  ZoomIn,
} from "lucide-react";
import { api, createQuickVideoSocket } from "../api/client";
import { DetectionSpotlightOverlay } from "../components/DetectionSpotlightOverlay";
import {
  ImageModelsResponse,
  ImageOpCatalogItem,
  ImageOpInstance,
  ImagePredictResponse,
  QuickVideoFramePayload,
  QuickVideoSummary,
} from "../types";

type MediaTab = "images" | "video";
type ViewMode = "annotated" | "preprocessed" | "compare" | "grid";

function formatDuration(sec?: number | null): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) return "--:--";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

interface ImageQueueItem {
  id: string;
  file: File;
  previewUrl: string;
  status: "idle" | "running" | "done" | "error";
  preprocessedB64?: string;
  result?: ImagePredictResponse;
  error?: string;
}

const VIDEO_EXT_RE = /\.(mp4|avi|mov|mkv|wmv|m4v|webm)$/i;

export const ImageStudio: React.FC = () => {
  const [catalog, setCatalog] = useState<ImageModelsResponse | null>(null);
  const [mediaTab, setMediaTab] = useState<MediaTab>("images");

  // Multi-image queue
  const [imageQueue, setImageQueue] = useState<ImageQueueItem[]>([]);
  const [activeImageId, setActiveImageId] = useState<string | null>(null);

  // Video / Stream source
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
  const [videoMeta, setVideoMeta] = useState<{ duration: number; width: number; height: number } | null>(null);
  const [videoSourceUri, setVideoSourceUri] = useState<string>("");
  const [videoSessionId, setVideoSessionId] = useState<string | null>(null);
  const [videoState, setVideoState] = useState<
    "idle" | "starting" | "running" | "paused" | "completed" | "stopped" | "failed"
  >("idle");
  const [videoFrame, setVideoFrame] = useState<QuickVideoFramePayload | null>(null);
  const [videoSummary, setVideoSummary] = useState<QuickVideoSummary | null>(null);
  const [replayIdx, setReplayIdx] = useState<number>(0);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<number>(1);
  const videoWsRef = useRef<WebSocket | null>(null);
  const lastLiveConfigRef = useRef<string>("");

  // Model selection
  const [modelMode, setModelMode] = useState<"preset" | "custom">("preset");
  const [family, setFamily] = useState<string>("yolo11");
  const [task, setTask] = useState<"det" | "seg">("det");
  const [size, setSize] = useState<string>("n");
  const [customModelPath, setCustomModelPath] = useState<string>("");
  const [conf, setConf] = useState<number>(0.25);
  const [iou, setIou] = useState<number>(0.45);
  const [imgsz, setImgsz] = useState<number>(640);

  // Image processing pipeline + drag-and-drop state
  const [ops, setOps] = useState<ImageOpInstance[]>([]);
  const [selectedNewOp, setSelectedNewOp] = useState<string>("gaussian_blur");
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // View & execution state
  const [viewMode, setViewMode] = useState<ViewMode>("annotated");
  const [gridLayer, setGridLayer] = useState<"annotated" | "preprocessed" | "original">("annotated");
  const [gridClassFilter, setGridClassFilter] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<{ current: number; total: number } | null>(null);
  const [isPredicting, setIsPredicting] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number } | null>(null);
  const [statusNotice, setStatusNotice] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [selectedDetIndex, setSelectedDetIndex] = useState<number | null>(null);
  const [hoveredDetIndex, setHoveredDetIndex] = useState<number | null>(null);
  const [detSearchText, setDetSearchText] = useState<string>("");
  const [zoomFocus, setZoomFocus] = useState<boolean>(false);
  const abortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    api
      .getImageModels()
      .then((res) => {
        setCatalog(res);
        if (res.local_models.length > 0) {
          setCustomModelPath(res.local_models[0].path);
        }
        if (res.ops_catalog.length > 0) {
          setSelectedNewOp(res.ops_catalog[0].op);
        }
      })
      .catch((e) => setErrorMsg(String(e)));

    return () => {
      abortRef.current?.abort();
      previewAbortRef.current?.abort();
      videoWsRef.current?.close();
    };
  }, []);

  const resolvedPresetModelName = useMemo(() => {
    const suffix = task === "seg" ? "-seg" : "";
    return `${family}${size}${suffix}.pt`;
  }, [family, size, task]);

  const activeModelName =
    modelMode === "preset" ? resolvedPresetModelName : customModelPath.trim();

  const isLocalCached = useMemo(() => {
    if (!catalog) return false;
    return catalog.local_models.some(
      (m) => m.name.toLowerCase() === resolvedPresetModelName.toLowerCase()
    );
  }, [catalog, resolvedPresetModelName]);

  const opsCatalogMap = useMemo(() => {
    const m: Record<string, ImageOpCatalogItem> = {};
    for (const item of catalog?.ops_catalog || []) {
      m[item.op] = item;
    }
    return m;
  }, [catalog]);

  const serializeOps = (list = ops) =>
    list.map((o) => ({ op: o.op, enabled: o.enabled, params: o.params }));

  useEffect(() => {
    if (!videoFile) {
      setVideoPreviewUrl("");
      setVideoMeta(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  // Live-sync filter/threshold changes ONLY when ops/conf/iou/imgsz actually change
  useEffect(() => {
    const sig = JSON.stringify({ ops: serializeOps(ops), conf, iou, imgsz });
    if (
      mediaTab === "video" &&
      videoSessionId &&
      (videoState === "running" || videoState === "paused")
    ) {
      if (lastLiveConfigRef.current === sig) return;
      const t = setTimeout(() => {
        lastLiveConfigRef.current = sig;
        const payload = {
          action: "update_config",
          ops: serializeOps(ops),
          conf,
          iou,
          imgsz,
        };
        if (videoWsRef.current && videoWsRef.current.readyState === WebSocket.OPEN) {
          videoWsRef.current.send(JSON.stringify(payload));
        } else {
          api.controlQuickVideo(videoSessionId, payload).catch(() => {});
        }
      }, 150);
      return () => clearTimeout(t);
    } else {
      lastLiveConfigRef.current = sig;
    }
  }, [ops, conf, iou, imgsz, mediaTab, videoSessionId, videoState]);

  // Replay timer for completed video timeline player
  useEffect(() => {
    if (!replayPlaying || !videoSummary || videoSummary.processed_frames <= 0) return;
    const fps = videoSummary.fps > 0 ? videoSummary.fps : 30;
    const intervalMs = Math.max(25, Math.round(1000 / (fps * replaySpeed)));
    const timer = window.setInterval(() => {
      setReplayIdx((prev) => {
        if (prev + 1 >= videoSummary.processed_frames) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [replayPlaying, videoSummary, replaySpeed]);

  const activeImageIndex = useMemo(
    () => imageQueue.findIndex((x) => x.id === activeImageId),
    [imageQueue, activeImageId]
  );
  const activeImage = activeImageIndex >= 0 ? imageQueue[activeImageIndex] : imageQueue[0] || null;

  const handleFilesSelected = (fileList: FileList | null, append = true) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg("");

    const files = Array.from(fileList);
    const videos = files.filter((f) => f.type.startsWith("video/") || VIDEO_EXT_RE.test(f.name));
    const images = files.filter((f) => !videos.includes(f));

    if (videos.length > 0 && images.length === 0) {
      setMediaTab("video");
      setVideoFile(videos[0]);
      setVideoSourceUri("");
      setVideoFrame(null);
      setVideoSummary(null);
      setReplayPlaying(false);
      setReplayIdx(0);
      setVideoState("idle");
      if (viewMode === "grid") setViewMode("annotated");
      return;
    }

    if (images.length > 0) {
      setMediaTab("images");
      const newItems: ImageQueueItem[] = images.map((f) => ({
        id: `${f.name}_${f.size}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        file: f,
        previewUrl: URL.createObjectURL(f),
        status: "idle",
      }));
      setImageQueue((prev) => {
        const next = append ? [...prev, ...newItems] : newItems;
        if (next.length > 1 && viewMode === "annotated") {
          setViewMode("grid");
        }
        return next;
      });
      setActiveImageId((prev) => (append && prev ? prev : newItems[0].id));
    }
  };

  const removeImageItem = (id: string) => {
    setImageQueue((prev) => {
      const target = prev.find((x) => x.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      const next = prev.filter((x) => x.id !== id);
      if (activeImageId === id) {
        setActiveImageId(next[0]?.id || null);
      }
      return next;
    });
  };

  const clearAllImages = () => {
    imageQueue.forEach((x) => URL.revokeObjectURL(x.previewUrl));
    setImageQueue([]);
    setActiveImageId(null);
  };

  // Preprocessing pipeline management
  const addOp = (opKey: string) => {
    const schema = opsCatalogMap[opKey];
    if (!schema) return;
    const defaults: Record<string, number | boolean> = {};
    Object.entries(schema.params).forEach(([k, v]) => {
      defaults[k] = v.default;
    });
    setOps((prev) => [
      ...prev,
      {
        uid: `${opKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        op: opKey,
        label: schema.label,
        enabled: true,
        params: defaults,
      },
    ]);
  };

  const moveOp = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= ops.length) return;
    setOps((prev) => {
      const copy = [...prev];
      const [removed] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, removed);
      return copy;
    });
  };

  const updateOpParam = (uid: string, key: string, value: number | boolean) => {
    setOps((prev) =>
      prev.map((item) =>
        item.uid === uid ? { ...item, params: { ...item.params, [key]: value } } : item
      )
    );
  };

  const handleCancelPreview = () => {
    previewAbortRef.current?.abort();
  };

  const handlePreviewFilters = async () => {
    if (imageQueue.length === 0) {
      setErrorMsg("請先上傳至少一張圖片");
      return;
    }
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setLoadingPreview(true);
    setErrorMsg("");
    setStatusNotice("");
    const serializedOps = serializeOps();
    const queueSnapshot = [...imageQueue];
    setPreviewProgress({ current: 0, total: queueSnapshot.length });

    let doneCount = 0;
    try {
      for (let i = 0; i < queueSnapshot.length; i++) {
        if (controller.signal.aborted) break;
        const item = queueSnapshot[i];
        setPreviewProgress({ current: i + 1, total: queueSnapshot.length });
        try {
          const res = await api.previewImageOps(item.file, serializedOps, controller.signal);
          doneCount++;
          setImageQueue((prev) =>
            prev.map((x) =>
              x.id === item.id ? { ...x, preprocessedB64: res.preprocessed_jpeg_b64 } : x
            )
          );
        } catch (err) {
          if (controller.signal.aborted) break;
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      }
      if (doneCount > 0) {
        setGridLayer("preprocessed");
        setViewMode(queueSnapshot.length > 1 ? "grid" : "preprocessed");
        setStatusNotice(`已完成 ${doneCount} 張影像前處理`);
      }
    } finally {
      setLoadingPreview(false);
      setPreviewProgress(null);
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
    }
  };

  const handleCancelPredict = () => {
    abortRef.current?.abort();
    if (videoSessionId) {
      api.controlQuickVideo(videoSessionId, { action: "stop" }).catch(() => {});
    }
  };

  // Multi-image batch recognition
  const handlePredictImages = async () => {
    if (imageQueue.length === 0) {
      setErrorMsg("請先上傳至少一張圖片");
      return;
    }
    if (!activeModelName) {
      setErrorMsg("請選擇或輸入 YOLO 模型名稱 / 路徑");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsPredicting(true);
    setErrorMsg("");
    setStatusNotice("");
    setGridClassFilter(null);
    setBatchProgress({ current: 0, total: imageQueue.length });

    const serializedOps = serializeOps();
    const queueSnapshot = [...imageQueue];
    let doneCount = 0;

    try {
      for (let i = 0; i < queueSnapshot.length; i++) {
        if (controller.signal.aborted) break;
        const item = queueSnapshot[i];
        setBatchProgress({ current: i + 1, total: queueSnapshot.length });
        setImageQueue((prev) =>
          prev.map((x) => (x.id === item.id ? { ...x, status: "running", error: undefined } : x))
        );

        try {
          const res = await api.predictImage(item.file, {
            modelName: activeModelName,
            conf,
            iou,
            imgsz,
            ops: serializedOps,
            signal: controller.signal,
          });
          doneCount++;
          setImageQueue((prev) =>
            prev.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: "done",
                    preprocessedB64: res.preprocessed_jpeg_b64,
                    result: res,
                  }
                : x
            )
          );
          if (i === 0 && queueSnapshot.length === 1) {
            setViewMode("annotated");
          }
        } catch (err) {
          if (controller.signal.aborted) {
            setImageQueue((prev) =>
              prev.map((x) => (x.id === item.id && x.status === "running" ? { ...x, status: "idle" } : x))
            );
            break;
          }
          const msg = err instanceof Error ? err.message : String(err);
          setImageQueue((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, status: "error", error: msg } : x))
          );
          setErrorMsg(msg);
        }
      }
      if (doneCount > 0) {
        setGridLayer("annotated");
        setStatusNotice(`已完成 ${doneCount} 張 YOLO 辨識`);
      }
      if (queueSnapshot.length > 1 && viewMode !== "compare") {
        setViewMode("grid");
      }
    } finally {
      setIsPredicting(false);
      setBatchProgress(null);
      setImageQueue((prev) =>
        prev.map((x) => (x.status === "running" ? { ...x, status: "idle" } : x))
      );
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  // Real-time video recognition
  const handleStartVideo = async () => {
    if (!videoFile && !videoSourceUri.trim()) {
      setErrorMsg("請先上傳影片檔案或輸入攝影機索引 (如 0) / RTSP 位址");
      return;
    }
    if (!activeModelName) {
      setErrorMsg("請選擇或輸入 YOLO 模型名稱 / 路徑");
      return;
    }

    videoWsRef.current?.close();
    setErrorMsg("");
    setStatusNotice("");
    setVideoState("starting");
    setVideoFrame(null);
    setVideoSummary(null);
    setReplayPlaying(false);
    setReplayIdx(0);
    if (viewMode === "grid") setViewMode("annotated");

    try {
      const started = await api.startQuickVideo({
        file: videoFile,
        sourceUri: videoSourceUri.trim(),
        modelName: activeModelName,
        conf,
        iou,
        imgsz,
        ops: serializeOps(),
      });
      setVideoSessionId(started.session_id);

      const loadCompletedSummary = (sid: string, autoPlay: boolean) => {
        api
          .getQuickVideoSummary(sid)
          .then((sum) => {
            setVideoSummary(sum);
            setReplayIdx(0);
            setReplayPlaying(autoPlay && sum.processed_frames > 1);
            setStatusNotice(
              `影片辨識完成（共 ${sum.processed_frames} 幀，總偵測 ${sum.total_detections} 個物件）`
            );
          })
          .catch(() => {});
      };

      const ws = createQuickVideoSocket(started.session_id);
      videoWsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg: QuickVideoFramePayload = JSON.parse(ev.data);
          if (msg.type === "frame") {
            setVideoFrame(msg);
            setVideoState(msg.paused ? "paused" : "running");
          } else if (msg.type === "status") {
            const finalStatus = (msg.status as "completed" | "stopped") || "completed";
            setVideoState(finalStatus);
            loadCompletedSummary(started.session_id, finalStatus === "completed");
          } else if (msg.type === "error") {
            setErrorMsg(msg.message || "影片辨識發生錯誤");
            setVideoState("failed");
          }
        } catch {
          // ignore malformed payload
        }
      };

      ws.onerror = () => {
        setErrorMsg("影片即時串流連線中斷");
        setVideoState((prev) => (prev === "running" || prev === "starting" ? "failed" : prev));
      };

      ws.onclose = () => {
        setVideoState((prev) => {
          if (prev === "running" || prev === "starting" || prev === "paused") {
            loadCompletedSummary(started.session_id, false);
            return "stopped";
          }
          return prev;
        });
      };
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
      setVideoState("failed");
    }
  };

  const sendVideoCmd = async (cmd: Record<string, unknown>) => {
    if (!videoSessionId) return;
    if (cmd.action === "pause") {
      setVideoState("paused");
    } else if (cmd.action === "resume") {
      setVideoState("running");
    }
    if (videoWsRef.current && videoWsRef.current.readyState === WebSocket.OPEN) {
      videoWsRef.current.send(JSON.stringify(cmd));
    } else {
      await api.controlQuickVideo(videoSessionId, cmd).catch((e) => {
        setErrorMsg(e instanceof Error ? e.message : String(e));
      });
    }
  };

  const handleDownloadResult = () => {
    if (mediaTab === "video") {
      if (!videoSessionId) return;
      const a = document.createElement("a");
      a.href = api.quickVideoDownloadUrl(videoSessionId);
      a.download = `yolo_${videoFile?.name || "video"}.mp4`;
      a.click();
      return;
    }
    const b64 = activeImage?.result?.annotated_jpeg_b64;
    if (!b64) return;
    const a = document.createElement("a");
    a.href = `data:image/jpeg;base64,${b64}`;
    a.download = `yolo_${activeImage?.result?.task || task}_${activeImage?.file.name || "result.jpg"}`;
    a.click();
  };

  // Aggregated stats across all completed images in multi-image batch
  const batchSummary = useMemo(() => {
    const completed = imageQueue.filter((x) => x.result);
    const totalDetections = completed.reduce((acc, x) => acc + (x.result?.detection_count || 0), 0);
    const classTotals: Record<string, number> = {};
    const classImageCounts: Record<string, number> = {};
    for (const item of completed) {
      for (const [k, v] of Object.entries(item.result?.class_counts || {})) {
        classTotals[k] = (classTotals[k] || 0) + v;
        if (v > 0) {
          classImageCounts[k] = (classImageCounts[k] || 0) + 1;
        }
      }
    }
    return {
      completedCount: completed.length,
      totalCount: imageQueue.length,
      totalDetections,
      classTotals,
      classImageCounts,
    };
  }, [imageQueue]);

  // Current active metrics for right sidebar & top bar
  const isVideoBusy = videoState === "starting" || videoState === "running" || videoState === "paused";
  const isVideoReplayReady =
    mediaTab === "video" && !isVideoBusy && Boolean(videoSummary && videoSummary.frames.length > 0);
  const activeReplayFrame = isVideoReplayReady
    ? videoSummary!.frames[Math.min(replayIdx, videoSummary!.frames.length - 1)]
    : null;
  const currentSummary =
    mediaTab === "video" ? activeReplayFrame || videoFrame : activeImage?.result || null;

  useEffect(() => {
    setSelectedDetIndex(null);
    setHoveredDetIndex(null);
  }, [activeImage?.id, mediaTab]);

  const selectedDetection = useMemo(
    () =>
      (currentSummary?.detections || []).find((d) => d.index === selectedDetIndex) || null,
    [currentSummary, selectedDetIndex]
  );

  const hoveredDetection = useMemo(
    () =>
      (currentSummary?.detections || []).find((d) => d.index === hoveredDetIndex) || null,
    [currentSummary, hoveredDetIndex]
  );

  const filteredDetections = useMemo(() => {
    const list = currentSummary?.detections || [];
    const q = detSearchText.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (d) => d.cls_name.toLowerCase().includes(q) || `#${d.index}`.includes(q)
    );
  }, [currentSummary, detSearchText]);

  const zoomTransformStyle = useMemo((): React.CSSProperties => {
    const w = currentSummary?.width || 0;
    const h = currentSummary?.height || 0;
    if (!zoomFocus || !selectedDetection || !w || !h) {
      return { transform: "scale(1)", transformOrigin: "50% 50%" };
    }
    const [x1, y1, x2, y2] = selectedDetection.bbox;
    const cx = (((x1 + x2) / 2) / w) * 100;
    const cy = (((y1 + y2) / 2) / h) * 100;
    return {
      transform: "scale(1.85)",
      transformOrigin: `${cx.toFixed(1)}% ${cy.toFixed(1)}%`,
      transition: "transform 220ms ease-out",
    };
  }, [zoomFocus, selectedDetection, currentSummary]);

  return (
    <div className="grid h-full grid-cols-12 gap-4 p-4">
      {/* Left: Media Upload + Model Selection + Drag-and-Drop Image Processing */}
      <div className="col-span-4 flex flex-col gap-2.5 overflow-y-auto pr-0.5">
        {/* 1. Media Source Card (Images Batch / Video Live) */}
        <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Upload className="h-3.5 w-3.5 text-blue-600" /> 1. 媒體來源（支援多圖 / 影片）
            </h2>
            <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                onClick={() => setMediaTab("images")}
                className={`flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                  mediaTab === "images" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
                }`}
              >
                <ImageIcon className="h-3 w-3" /> 多張圖片
              </button>
              <button
                onClick={() => setMediaTab("video")}
                className={`flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                  mediaTab === "video" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
                }`}
              >
                <Film className="h-3 w-3" /> 影片即時
              </button>
            </div>
          </div>

          {mediaTab === "images" ? (
            <div className="space-y-2">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFilesSelected(e.dataTransfer.files, true);
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-3 py-3.5 text-center transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <ImageIcon className="mb-1 h-5 w-5 text-blue-500" />
                <span className="text-xs font-medium text-slate-700">
                  {imageQueue.length > 0
                    ? `已載入 ${imageQueue.length} 張圖片（點擊或拖曳繼續新增）`
                    : "點擊選擇或拖曳多張圖片至此（支援同時比較多場景）"}
                </span>
                <span className="mt-0.5 text-[10px] text-slate-400">
                  支援 JPG / PNG / BMP / WEBP 多選上傳
                </span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFilesSelected(e.target.files, true);
                    e.target.value = "";
                  }}
                />
              </label>

              {imageQueue.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span>佇列清單 ({imageQueue.length})</span>
                    <button
                      onClick={clearAllImages}
                      disabled={isPredicting}
                      className="text-rose-600 hover:underline disabled:opacity-40"
                    >
                      全部清空
                    </button>
                  </div>
                  <div className="max-h-28 space-y-1 overflow-y-auto pr-0.5">
                    {imageQueue.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => setActiveImageId(item.id)}
                        className={`flex cursor-pointer items-center justify-between rounded-md border px-2 py-1 text-[11px] transition ${
                          activeImage?.id === item.id
                            ? "border-blue-400 bg-blue-50/70"
                            : "border-slate-200 bg-slate-50 hover:bg-slate-100"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <img
                            src={item.previewUrl}
                            alt=""
                            className="h-6 w-8 shrink-0 rounded object-cover"
                          />
                          <span className="truncate font-medium text-slate-700">
                            {item.file.name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {item.status === "running" && (
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">
                              辨識中
                            </span>
                          )}
                          {item.status === "done" && item.result && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                              {item.result.detection_count} 物件
                            </span>
                          )}
                          {item.status === "error" && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              失敗
                            </span>
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              removeImageItem(item.id);
                            }}
                            disabled={isPredicting}
                            className="text-slate-400 hover:text-rose-600 disabled:opacity-40"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFilesSelected(e.dataTransfer.files, false);
                }}
                className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-center transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <Film className="mb-1 h-5 w-5 text-blue-500" />
                <span className="font-medium text-slate-700">
                  {videoFile ? `已選影片：${videoFile.name}` : "點擊選擇或拖曳影片檔至此"}
                </span>
                <span className="mt-0.5 text-[10px] text-slate-400">
                  支援 MP4 / AVI / MOV / MKV / WEBM
                </span>
                <input
                  type="file"
                  accept="video/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    if (f) {
                      setVideoFile(f);
                      setVideoSourceUri("");
                    }
                    e.target.value = "";
                  }}
                />
              </label>
              {videoFile && videoPreviewUrl && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="truncate font-semibold text-slate-700">{videoFile.name}</span>
                    {videoMeta && (
                      <span className="shrink-0 font-mono text-slate-500">
                        {videoMeta.width}×{videoMeta.height} · {formatDuration(videoMeta.duration)}
                      </span>
                    )}
                  </div>
                  <video
                    src={videoPreviewUrl}
                    muted
                    playsInline
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      setVideoMeta({
                        duration: v.duration || 0,
                        width: v.videoWidth || 0,
                        height: v.videoHeight || 0,
                      });
                    }}
                    className="h-24 w-full rounded bg-[#0B0F17] object-contain"
                  />
                </div>
              )}

              <div className="flex items-center gap-1.5">
                <Camera className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <input
                  value={videoSourceUri}
                  onChange={(e) => {
                    setVideoSourceUri(e.target.value);
                    if (e.target.value.trim()) setVideoFile(null);
                  }}
                  placeholder="或輸入本機攝影機 0 / RTSP URL"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* 2. Model Selection Card */}
        <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Layers className="h-3.5 w-3.5 text-blue-600" /> 2. 模型與任務（det / seg）
            </h2>
            <div className="flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                onClick={() => setModelMode("preset")}
                className={`rounded-md px-2 py-0.5 font-medium ${
                  modelMode === "preset" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
                }`}
              >
                預訓練模型
              </button>
              <button
                onClick={() => setModelMode("custom")}
                className={`rounded-md px-2 py-0.5 font-medium ${
                  modelMode === "custom" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600"
                }`}
              >
                本機 .pt
              </button>
            </div>
          </div>

          {modelMode === "preset" ? (
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-1.5">
                {(catalog?.presets.tasks || [
                  { id: "det", label: "物件偵測 (det)" },
                  { id: "seg", label: "實例分割 (seg)" },
                ]).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setTask(t.id as "det" | "seg")}
                    className={`rounded-lg border px-2 py-1.5 text-left text-[11px] font-medium transition ${
                      task === t.id
                        ? "border-blue-500 bg-blue-50 text-blue-700"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={family}
                  onChange={(e) => setFamily(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-800"
                >
                  {(catalog?.presets.families || ["yolo11", "yolov8"]).map((f) => (
                    <option key={f} value={f}>
                      {f.toUpperCase()}
                    </option>
                  ))}
                </select>
                <select
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-800"
                >
                  {(catalog?.presets.sizes || [
                    { id: "n", label: "Nano (n)" },
                    { id: "s", label: "Small (s)" },
                    { id: "m", label: "Medium (m)" },
                    { id: "l", label: "Large (l)" },
                    { id: "x", label: "XLarge (x)" },
                  ]).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1">
                <span className="font-mono text-[11px] font-semibold text-slate-700">
                  {resolvedPresetModelName}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    isLocalCached
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-blue-100 text-blue-700"
                  }`}
                >
                  {isLocalCached ? "本機快取" : "自動下載"}
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5 text-xs">
              {catalog && catalog.local_models.length > 0 && (
                <select
                  value={customModelPath}
                  onChange={(e) => setCustomModelPath(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800"
                >
                  {catalog.local_models.map((m) => (
                    <option key={m.path} value={m.path}>
                      {m.name} ({m.path})
                    </option>
                  ))}
                </select>
              )}
              <input
                value={customModelPath}
                onChange={(e) => setCustomModelPath(e.target.value)}
                placeholder="C:\path\to\best.pt"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800"
              />
            </div>
          )}

          <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-slate-100 pt-2 text-xs">
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">Conf ({conf})</label>
              <input
                type="range"
                min="0.05"
                max="0.95"
                step="0.05"
                value={conf}
                onChange={(e) => setConf(parseFloat(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">IoU ({iou})</label>
              <input
                type="range"
                min="0.1"
                max="0.95"
                step="0.05"
                value={iou}
                onChange={(e) => setIou(parseFloat(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
            <div>
              <label className="mb-0.5 block text-[11px] text-slate-500">尺寸</label>
              <select
                value={imgsz}
                onChange={(e) => setImgsz(parseInt(e.target.value, 10))}
                className="w-full rounded border border-slate-200 bg-slate-50 px-1.5 py-1 text-xs text-slate-800"
              >
                {[320, 480, 640, 960, 1280].map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 3. Drag-and-Drop Image Processing Pipeline */}
        <div className="flex flex-1 flex-col rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Sliders className="h-3.5 w-3.5 text-blue-600" /> 3. 影像前處理（可拖拉排序）
            </h2>
            {ops.length > 0 && (
              <button
                onClick={() => setOps([])}
                className="text-[11px] text-slate-400 hover:text-rose-600"
              >
                清空全部
              </button>
            )}
          </div>

          <div className="mb-2 flex gap-1.5">
            <select
              value={selectedNewOp}
              onChange={(e) => setSelectedNewOp(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800"
            >
              {(catalog?.ops_catalog || []).map((item) => (
                <option key={item.op} value={item.op}>
                  {item.label}
                </option>
              ))}
            </select>
            <button
              onClick={() => addOp(selectedNewOp)}
              className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" /> 加入
            </button>
          </div>

          <div className="mb-2 flex flex-wrap gap-1">
            {[
              { op: "gaussian_blur", text: "+ 高斯模糊" },
              { op: "sharpen", text: "+ 銳化" },
              { op: "erode", text: "+ 侵蝕" },
              { op: "dilate", text: "+ 膨脹" },
              { op: "clahe", text: "+ 對比增強" },
            ].map((q) => (
              <button
                key={q.op}
                onClick={() => addOp(q.op)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                {q.text}
              </button>
            ))}
          </div>

          {/* Draggable Pipeline List */}
          <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
            {ops.map((item, idx) => {
              const schema = opsCatalogMap[item.op];
              const isDropTarget = dragOverIndex === idx && dragIndex !== idx;
              return (
                <div
                  key={item.uid}
                  draggable
                  onDragStart={(e) => {
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOverIndex(idx);
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === idx) setDragOverIndex(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null) moveOp(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  className={`rounded-lg border p-2.5 text-xs transition ${
                    isDropTarget
                      ? "border-blue-500 bg-blue-50 ring-2 ring-blue-300"
                      : item.enabled
                      ? "border-blue-200 bg-blue-50/30"
                      : "border-slate-200 bg-slate-50 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="cursor-grab text-slate-400 hover:text-slate-700 active:cursor-grabbing"
                        title="按住拖曳調整順序"
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <label className="flex cursor-pointer items-center gap-1.5 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            setOps((prev) =>
                              prev.map((x) =>
                                x.uid === item.uid ? { ...x, enabled: e.target.checked } : x
                              )
                            )
                          }
                        />
                        <span>
                          {idx + 1}. {item.label}
                        </span>
                      </label>
                    </div>
                    <div className="flex items-center gap-1 text-slate-400">
                      <button
                        onClick={() => moveOp(idx, idx - 1)}
                        className="hover:text-slate-700"
                        title="上移"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => moveOp(idx, idx + 1)}
                        className="hover:text-slate-700"
                        title="下移"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setOps((prev) => prev.filter((x) => x.uid !== item.uid))}
                        className="hover:text-rose-600"
                        title="移除"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {schema && Object.keys(schema.params).length > 0 && (
                    <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-200/70 pt-2">
                      {Object.entries(schema.params).map(([pkey, ps]) => {
                        const val = item.params[pkey] ?? ps.default;
                        return (
                          <div key={pkey}>
                            {ps.type === "bool" ? (
                              <label className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                <input
                                  type="checkbox"
                                  checked={Boolean(val)}
                                  onChange={(e) =>
                                    updateOpParam(item.uid, pkey, e.target.checked)
                                  }
                                />
                                {ps.label}
                              </label>
                            ) : (
                              <>
                                <div className="flex justify-between text-[11px] text-slate-600">
                                  <span>{ps.label}</span>
                                  <span className="font-mono font-semibold text-blue-700">
                                    {String(val)}
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={ps.min}
                                  max={ps.max}
                                  step={ps.step}
                                  value={Number(val)}
                                  onChange={(e) =>
                                    updateOpParam(
                                      item.uid,
                                      pkey,
                                      ps.type === "int"
                                        ? parseInt(e.target.value, 10)
                                        : parseFloat(e.target.value)
                                    )
                                  }
                                  className="w-full accent-blue-600"
                                />
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {ops.length === 0 && (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-3 text-center text-[11px] text-slate-400">
                目前未加入前處理濾鏡，可直接加入並拖曳排序。
              </div>
            )}
          </div>

          {/* Action Buttons */}
          {mediaTab === "images" ? (
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
              {loadingPreview ? (
                <button
                  onClick={handleCancelPreview}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-amber-600"
                >
                  <Square className="h-3.5 w-3.5" />
                  停止預覽 ({previewProgress ? `${previewProgress.current}/${previewProgress.total}` : "..."})
                </button>
              ) : (
                <button
                  onClick={handlePreviewFilters}
                  disabled={imageQueue.length === 0 || isPredicting}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  {imageQueue.length > 1 ? `預覽前處理 (${imageQueue.length} 張)` : "預覽前處理"}
                </button>
              )}

              {isPredicting ? (
                <button
                  onClick={handleCancelPredict}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
                >
                  <Square className="h-3.5 w-3.5" />
                  停止 ({batchProgress ? `${batchProgress.current}/${batchProgress.total}` : "..."})
                </button>
              ) : (
                <button
                  onClick={handlePredictImages}
                  disabled={imageQueue.length === 0 || loadingPreview}
                  className="flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {imageQueue.length > 1
                    ? `批次辨識 (${imageQueue.length} 張)`
                    : "執行 YOLO 辨識"}
                </button>
              )}
            </div>
          ) : (
            <div className="mt-3 border-t border-slate-100 pt-3">
              {isVideoBusy ? (
                <button
                  onClick={() => sendVideoCmd({ action: "stop" })}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
                >
                  <Square className="h-3.5 w-3.5" />
                  {videoState === "starting" ? "連線啟動中... 點擊停止" : "停止即時辨識"}
                </button>
              ) : (
                <button
                  onClick={handleStartVideo}
                  disabled={!videoFile && !videoSourceUri.trim()}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" /> 開始影片即時辨識
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center: Upgraded Rich Output Switcher + Visual Canvas / Multi-Image Grid */}
      <div className="col-span-5 flex flex-col gap-2.5 overflow-hidden">
        {/* Redesigned Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-zinc-200/75 bg-white/95 px-3 py-2 shadow-sm">
          {/* Segmented View Switcher */}
          <div className="inline-flex rounded-full border border-zinc-200/80 bg-zinc-100/80 p-0.5 text-xs">
            <button
              onClick={() => setViewMode("annotated")}
              className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                viewMode === "annotated"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Scan className="h-3.5 w-3.5 text-indigo-600" /> 辨識結果
            </button>
            <button
              onClick={() => setViewMode("preprocessed")}
              className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                viewMode === "preprocessed"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Wand2 className="h-3.5 w-3.5 text-indigo-600" /> 前處理
            </button>
            <button
              onClick={() => setViewMode("compare")}
              className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                viewMode === "compare"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Columns className="h-3.5 w-3.5 text-indigo-600" /> 三圖對比
            </button>
            {mediaTab === "video" && videoSummary && (
          <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
            <h3 className="mb-2 text-xs font-bold text-slate-800">
              全片辨識統計（共 {videoSummary.processed_frames} 幀）
            </h3>
            <div className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <span className="text-slate-600">全片累計偵測框</span>
              <span className="font-bold text-blue-600">{videoSummary.total_detections}</span>
            </div>
            {Object.keys(videoSummary.class_totals).length > 0 && (
              <div className="flex flex-wrap gap-1">
                {Object.entries(videoSummary.class_totals).map(([cls, cnt]) => (
                  <span
                    key={cls}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700"
                  >
                    {cls} × {cnt}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {mediaTab === "images" && imageQueue.length > 1 && (
              <button
                onClick={() => setViewMode("grid")}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                  viewMode === "grid"
                    ? "bg-white text-blue-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" /> 多圖總覽 ({imageQueue.length})
              </button>
            )}
          </div>

          {/* Right Status + Pager + Download */}
          <div className="flex items-center gap-1.5 text-[11px]">
            {selectedDetection && (
              <>
                <button
                  onClick={() => setZoomFocus((v) => !v)}
                  className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-medium transition ${
                    zoomFocus
                      ? "border-amber-400 bg-amber-100 text-amber-800"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                  title="放大並聚焦至目前定位的物件"
                >
                  <ZoomIn className="h-3 w-3" /> 特寫放大
                </button>
                <button
                  onClick={() => {
                    setSelectedDetIndex(null);
                    setZoomFocus(false);
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600 hover:bg-slate-100"
                >
                  取消定位
                </button>
              </>
            )}

            {currentSummary && (
              <>
                <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono font-bold text-blue-700">
                  {currentSummary.task?.toUpperCase() || task.toUpperCase()}
                </span>
                <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-slate-600">
                  {mediaTab === "video"
                    ? `${videoFrame?.actual_fps ?? "-"} FPS`
                    : `${currentSummary.inference_ms ?? "-"} ms`}
                </span>
              </>
            )}

            {mediaTab === "images" && imageQueue.length > 1 && viewMode !== "grid" && (
              <div className="flex items-center rounded-lg border border-slate-200 bg-slate-50">
                <button
                  onClick={() => {
                    const prevIdx =
                      (activeImageIndex - 1 + imageQueue.length) % imageQueue.length;
                    setActiveImageId(imageQueue[prevIdx].id);
                  }}
                  className="p-1 text-slate-600 hover:text-blue-600"
                  title="上一張"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1.5 font-mono font-semibold text-slate-700">
                  {activeImageIndex + 1}/{imageQueue.length}
                </span>
                <button
                  onClick={() => {
                    const nextIdx = (activeImageIndex + 1) % imageQueue.length;
                    setActiveImageId(imageQueue[nextIdx].id);
                  }}
                  className="p-1 text-slate-600 hover:text-blue-600"
                  title="下一張"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {((mediaTab === "images" && activeImage?.result?.annotated_jpeg_b64) ||
              (mediaTab === "video" && videoSummary?.video_ready)) && (
              <button
                onClick={handleDownloadResult}
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                title={mediaTab === "video" ? "下載完整辨識結果影片 (.mp4)" : "下載目前結果圖"}
              >
                <Download className="h-3.5 w-3.5" />
                {mediaTab === "video" ? "下載完整影片" : "下載"}
              </button>
            )}
          </div>
        </div>

        {statusNotice && !errorMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
            ✓ {statusNotice}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        {/* Main Viewer Area */}
        <div className="flex flex-1 flex-col overflow-auto rounded-2xl border border-zinc-200/75 bg-white/95 p-3 shadow-sm">
          {mediaTab === "images" ? (
            imageQueue.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-400">
                <Sparkles className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                請於左側上傳單張或多張圖片，選擇模型（det / seg）與影像處理功能後執行辨識
              </div>
            ) : viewMode === "grid" ? (
              <div className="flex flex-1 flex-col gap-3 overflow-hidden">
                {/* Multi-Image Summary & Layer Control Banner */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs">
                      <span className="font-bold text-slate-800">
                        多圖總覽（{imageQueue.length} 張）
                      </span>
                      <span className="ml-2 text-slate-500">
                        {batchSummary.completedCount > 0
                          ? `共偵測 ${batchSummary.totalDetections} 個物件 · ${Object.keys(batchSummary.classTotals).length} 種類別`
                          : "尚未執行 YOLO 辨識，可先切換前處理預覽或執行批次辨識"}
                      </span>
                    </div>

                    <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                      {[
                        { id: "annotated", label: "辨識結果" },
                        { id: "preprocessed", label: "前處理" },
                        { id: "original", label: "原圖" },
                      ].map((layer) => (
                        <button
                          key={layer.id}
                          onClick={() =>
                            setGridLayer(layer.id as "annotated" | "preprocessed" | "original")
                          }
                          className={`rounded-md px-2 py-0.5 font-medium transition ${
                            gridLayer === layer.id
                              ? "bg-blue-600 text-white"
                              : "text-slate-600 hover:bg-slate-100"
                          }`}
                        >
                          {layer.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Aggregated Objects Across All Images */}
                  {batchSummary.completedCount > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2">
                      <span className="text-[11px] font-medium text-slate-500">總出現物件：</span>
                      <button
                        onClick={() => setGridClassFilter(null)}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                          gridClassFilter === null
                            ? "bg-slate-800 text-white"
                            : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        全部 ({batchSummary.totalDetections})
                      </button>
                      {Object.entries(batchSummary.classTotals)
                        .sort((a, b) => b[1] - a[1])
                        .map(([cls, cnt]) => (
                          <button
                            key={cls}
                            onClick={() =>
                              setGridClassFilter((prev) => (prev === cls ? null : cls))
                            }
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                              gridClassFilter === cls
                                ? "bg-blue-600 text-white shadow-sm"
                                : "border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                            }`}
                          >
                            {cls} × {cnt}（{batchSummary.classImageCounts[cls] || 0}張）
                          </button>
                        ))}
                      {Object.keys(batchSummary.classTotals).length === 0 && (
                        <span className="text-[11px] text-slate-400">全部圖片皆未偵測到目標物件</span>
                      )}
                    </div>
                  )}
                </div>

                {/* Grid Cards */}
                <div className="grid flex-1 grid-cols-2 gap-3 overflow-y-auto pr-0.5">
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
                            setActiveImageId(item.id);
                            setViewMode(
                              gridLayer === "preprocessed" && !item.result
                                ? "preprocessed"
                                : "annotated"
                            );
                          }}
                          className={`group cursor-pointer overflow-hidden rounded-xl border bg-slate-50 transition hover:shadow-md ${
                            isActive ? "border-blue-500 ring-2 ring-blue-200" : "border-slate-200"
                          }`}
                        >
                          <div className="relative aspect-video bg-[#0B0F17]">
                            <img
                              src={thumb}
                              alt={item.file.name}
                              className="h-full w-full object-contain"
                            />
                            <div className="absolute left-2 top-2">
                              {gridLayer === "preprocessed" && item.preprocessedB64 && (
                                <span className="rounded bg-[#0B0F17]/75 px-1.5 py-0.5 text-[10px] font-medium text-white">
                                  已前處理
                                </span>
                              )}
                            </div>
                            <div className="absolute right-2 top-2">
                              {item.status === "running" && (
                                <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                  辨識中...
                                </span>
                              )}
                              {item.status === "done" && item.result && (
                                <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                                  {item.result.detection_count} 物件 · {item.result.inference_ms}ms
                                </span>
                              )}
                              {item.status === "error" && (
                                <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">
                                  失敗
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="p-2">
                            <div className="truncate text-xs font-semibold text-slate-800">
                              {item.file.name}
                            </div>
                            {item.result && Object.keys(item.result.class_counts).length > 0 ? (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {Object.entries(item.result.class_counts).map(([cls, cnt]) => (
                                  <span
                                    key={cls}
                                    className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700"
                                  >
                                    {cls}×{cnt}
                                  </span>
                                ))}
                              </div>
                            ) : item.result ? (
                              <div className="mt-1 text-[10px] text-slate-400">未偵測到物件</div>
                            ) : item.preprocessedB64 ? (
                              <div className="mt-1 text-[10px] text-blue-600">已套用前處理預覽</div>
                            ) : (
                              <div className="mt-1 text-[10px] text-slate-400">待處理</div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            ) : !activeImage ? null : viewMode === "compare" ? (
              <div className="grid w-full grid-cols-1 gap-3 overflow-y-auto">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-slate-600">
                    原始圖片 · {activeImage.file.name}
                  </div>
                  <img
                    src={activeImage.previewUrl}
                    alt="Original"
                    className="mx-auto max-h-56 rounded object-contain"
                  />
                </div>
                {activeImage.preprocessedB64 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                    <div className="mb-1 text-[11px] font-semibold text-slate-600">前處理後影像</div>
                    <img
                      src={`data:image/jpeg;base64,${activeImage.preprocessedB64}`}
                      alt="Preprocessed"
                      className="mx-auto max-h-56 rounded object-contain"
                    />
                  </div>
                )}
                {activeImage.result?.annotated_jpeg_b64 && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-2">
                    <div className="mb-1 text-[11px] font-semibold text-blue-700">
                      YOLO {activeImage.result.task.toUpperCase()} 辨識結果
                    </div>
                    <div className="flex justify-center overflow-hidden rounded">
                      <div className="relative inline-block" style={zoomTransformStyle}>
                        <img
                          src={`data:image/jpeg;base64,${activeImage.result.annotated_jpeg_b64}`}
                          alt="Annotated"
                          className="block max-h-60 w-auto rounded object-contain"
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
              <div className="flex flex-1 items-center justify-center overflow-hidden">
                <div className="relative inline-block" style={zoomTransformStyle}>
                  <img
                    src={`data:image/jpeg;base64,${activeImage.preprocessedB64}`}
                    alt="Preprocessed"
                    className="block max-h-[68vh] w-auto rounded-lg object-contain"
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
              <div className="flex flex-1 items-center justify-center overflow-hidden">
                <div className="relative inline-block" style={zoomTransformStyle}>
                  <img
                    src={`data:image/jpeg;base64,${activeImage.result.annotated_jpeg_b64}`}
                    alt="YOLO Result"
                    className="block max-h-[68vh] w-auto rounded-lg object-contain"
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
              <div className="flex flex-1 items-center justify-center">
                <img
                  src={activeImage.previewUrl}
                  alt="Original"
                  className="max-h-full max-w-full rounded-lg object-contain"
                />
              </div>
            )
          ) : /* Video Preview / Live Stream / Completed Replay View */ isVideoReplayReady &&
            videoSessionId &&
            activeReplayFrame ? (
            viewMode === "compare" ? (
              <div className="grid w-full grid-cols-1 gap-2.5 overflow-y-auto">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-slate-600">
                    原始影格 #{activeReplayFrame.frame_idx}
                  </div>
                  <img
                    src={api.quickVideoFrameUrl(videoSessionId, activeReplayFrame.frame_idx, "original")}
                    alt="Original Frame"
                    className="mx-auto max-h-52 rounded object-contain"
                  />
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-slate-600">
                    前處理影格 #{activeReplayFrame.frame_idx}
                  </div>
                  <img
                    src={api.quickVideoFrameUrl(videoSessionId, activeReplayFrame.frame_idx, "preprocessed")}
                    alt="Preprocessed Frame"
                    className="mx-auto max-h-52 rounded object-contain"
                  />
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-blue-700">
                    YOLO {activeReplayFrame.task.toUpperCase()} 辨識結果 #{activeReplayFrame.frame_idx}
                  </div>
                  <div className="flex justify-center overflow-hidden rounded">
                    <div className="relative inline-block" style={zoomTransformStyle}>
                      <img
                        src={api.quickVideoFrameUrl(videoSessionId, activeReplayFrame.frame_idx, "annotated")}
                        alt="Annotated Frame"
                        className="block max-h-56 w-auto rounded object-contain"
                      />
                      <DetectionSpotlightOverlay
                        width={activeReplayFrame.width || 0}
                        height={activeReplayFrame.height || 0}
                        selectedDetection={selectedDetection}
                        hoveredDetection={hoveredDetection}
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#0B0F17]">
                <div className="relative inline-block" style={zoomTransformStyle}>
                  <img
                    src={api.quickVideoFrameUrl(
                      videoSessionId,
                      activeReplayFrame.frame_idx,
                      viewMode === "preprocessed" ? "preprocessed" : "annotated"
                    )}
                    alt="Video Replay Frame"
                    className="block max-h-[62vh] w-auto object-contain"
                  />
                  <DetectionSpotlightOverlay
                    width={activeReplayFrame.width || 0}
                    height={activeReplayFrame.height || 0}
                    selectedDetection={selectedDetection}
                    hoveredDetection={hoveredDetection}
                  />
                </div>
              </div>
            )
          ) : !videoFrame ? (
            videoPreviewUrl && videoState !== "starting" ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg bg-[#0B0F17] p-2">
                <video
                  src={videoPreviewUrl}
                  controls
                  className="max-h-[62vh] w-auto rounded"
                />
                <span className="text-[11px] text-slate-300">
                  已載入預覽影片（點擊左下角「開始影片即時辨識」開始推論）
                </span>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center text-center text-xs text-slate-400">
                <Film className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                {videoState === "starting"
                  ? "正在載入 YOLO 模型與開啟影像串流..."
                  : "請於左側上傳影片檔或輸入攝影機來源後點擊「開始影片即時辨識」"}
              </div>
            )
          ) : viewMode === "compare" ? (
            <div className="grid w-full grid-cols-1 gap-2.5 overflow-y-auto">
              {videoFrame.original_jpeg_b64 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-slate-600">原始影格</div>
                  <img
                    src={`data:image/jpeg;base64,${videoFrame.original_jpeg_b64}`}
                    alt="Original Frame"
                    className="mx-auto max-h-52 rounded object-contain"
                  />
                </div>
              )}
              {videoFrame.preprocessed_jpeg_b64 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-slate-600">前處理影格</div>
                  <img
                    src={`data:image/jpeg;base64,${videoFrame.preprocessed_jpeg_b64}`}
                    alt="Preprocessed Frame"
                    className="mx-auto max-h-52 rounded object-contain"
                  />
                </div>
              )}
              {videoFrame.annotated_jpeg_b64 && (
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-2">
                  <div className="mb-1 text-[11px] font-semibold text-blue-700">
                    YOLO {videoFrame.task?.toUpperCase()} 即時結果
                  </div>
                  <div className="flex justify-center overflow-hidden rounded">
                    <div className="relative inline-block" style={zoomTransformStyle}>
                      <img
                        src={`data:image/jpeg;base64,${videoFrame.annotated_jpeg_b64}`}
                        alt="Annotated Frame"
                        className="block max-h-56 w-auto rounded object-contain"
                      />
                      <DetectionSpotlightOverlay
                        width={videoFrame.width || 0}
                        height={videoFrame.height || 0}
                        selectedDetection={selectedDetection}
                        hoveredDetection={hoveredDetection}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#0B0F17]">
              <div className="relative inline-block" style={zoomTransformStyle}>
                <img
                  src={`data:image/jpeg;base64,${
                    viewMode === "preprocessed"
                      ? videoFrame.preprocessed_jpeg_b64
                      : videoFrame.annotated_jpeg_b64
                  }`}
                  alt="Video Stream"
                  className="block max-h-[65vh] w-auto object-contain"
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

        {/* Live Video Timeline & Controls Bar (Streaming OR Completed Replay) */}
        {mediaTab === "video" && isVideoReplayReady && videoSummary && activeReplayFrame ? (
          <div className="rounded-2xl border border-zinc-200/75 bg-white/95 px-3.5 py-2.5 text-xs shadow-sm">
            {/* Interactive Replay Timeline Scrubber */}
            <div className="mb-2">
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-600">
                <span className="font-semibold text-emerald-700">
                  ✓ 完整影片回放（{formatDuration(activeReplayFrame.t)} /{" "}
                  {formatDuration(videoSummary.processed_frames / (videoSummary.fps || 30))}）
                </span>
                <span className="font-mono">
                  Frame {activeReplayFrame.frame_idx + 1} / {videoSummary.processed_frames}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, videoSummary.processed_frames - 1)}
                value={replayIdx}
                onChange={(e) => {
                  setReplayPlaying(false);
                  setReplayIdx(parseInt(e.target.value, 10));
                }}
                className="w-full accent-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    if (replayIdx >= videoSummary.processed_frames - 1) setReplayIdx(0);
                    setReplayPlaying((p) => !p);
                  }}
                  className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1 font-medium text-white hover:bg-blue-700"
                >
                  {replayPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" /> 暫停回放
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" /> 播放完整結果
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIdx((i) => Math.max(0, i - 1));
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100"
                >
                  上一幀
                </button>
                <button
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIdx((i) => Math.min(videoSummary.processed_frames - 1, i + 1));
                  }}
                  className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100"
                >
                  下一幀
                </button>
              </div>

              <div className="flex items-center gap-1 text-[11px] text-slate-500">
                <span>倍速:</span>
                {[0.25, 0.5, 1, 2].map((r) => (
                  <button
                    key={r}
                    onClick={() => setReplaySpeed(r)}
                    className={`rounded px-1.5 py-0.5 font-medium ${
                      replaySpeed === r
                        ? "bg-blue-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {r}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          mediaTab === "video" &&
          videoFrame && (
            <div className="rounded-2xl border border-zinc-200/75 bg-white/95 px-3.5 py-2.5 text-xs shadow-sm">
              {/* Live Progress Timeline & ETA */}
              <div className="mb-2">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-blue-700">
                    辨識進度 {videoFrame.progress_pct ?? 0}% · Frame {(videoFrame.frame_idx ?? 0) + 1}
                    {videoFrame.total_frames ? ` / ${videoFrame.total_frames}` : ""}
                  </span>
                  <span className="font-mono text-slate-600">
                    已耗時 {formatDuration(videoFrame.elapsed_sec)} · 預估剩餘{" "}
                    {formatDuration(videoFrame.eta_sec)} · {videoFrame.actual_fps ?? "-"} FPS
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    style={{ width: `${Math.min(100, Math.max(2, videoFrame.progress_pct ?? 0))}%` }}
                    className="h-full rounded-full bg-blue-600 transition-all duration-200"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {videoState === "paused" ? (
                    <button
                      onClick={() => sendVideoCmd({ action: "resume" })}
                      className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 font-medium text-white hover:bg-emerald-700"
                    >
                      <Play className="h-3.5 w-3.5" /> 繼續
                    </button>
                  ) : (
                    <button
                      onClick={() => sendVideoCmd({ action: "pause" })}
                      disabled={!isVideoBusy}
                      className="flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 font-medium text-white hover:bg-amber-600 disabled:opacity-40"
                    >
                      <Pause className="h-3.5 w-3.5" /> 暫停
                    </button>
                  )}
                  <button
                    onClick={() => sendVideoCmd({ action: "step", delta: -1 })}
                    disabled={!isVideoBusy}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    上一幀
                  </button>
                  <button
                    onClick={() => sendVideoCmd({ action: "step", delta: 1 })}
                    disabled={!isVideoBusy}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  >
                    下一幀
                  </button>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                  {[0.25, 0.5, 1, 2].map((r) => (
                    <button
                      key={r}
                      onClick={() => sendVideoCmd({ action: "set_speed", rate: r })}
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        (videoFrame.speed_rate ?? 1) === r
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {r}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )
        )}
      </div>

      {/* Right: Summary & Detections Table */}
      <div className="col-span-3 flex flex-col gap-3 overflow-hidden">
        {mediaTab === "video" && videoSummary && (
          <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
            <h3 className="mb-2 text-xs font-bold text-slate-800">
              全片辨識統計（共 {videoSummary.processed_frames} 幀）
            </h3>
            <div className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <span className="text-slate-600">全片累計偵測框</span>
              <span className="font-bold text-blue-600">{videoSummary.total_detections}</span>
            </div>
            {Object.keys(videoSummary.class_totals).length > 0 && (
              <div className="flex flex-wrap gap-1">
                {Object.entries(videoSummary.class_totals).map(([cls, cnt]) => (
                  <span
                    key={cls}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700"
                  >
                    {cls} × {cnt}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {mediaTab === "images" && imageQueue.length > 1 && (
          <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
            <h3 className="mb-2 text-xs font-bold text-slate-800">
              全批次彙總（{batchSummary.completedCount}/{batchSummary.totalCount} 張已完成）
            </h3>
            <div className="mb-2 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
              <span className="text-slate-600">總偵測物件數</span>
              <span className="font-bold text-blue-600">{batchSummary.totalDetections}</span>
            </div>
            {Object.keys(batchSummary.classTotals).length > 0 && (
              <div className="flex flex-wrap gap-1">
                {Object.entries(batchSummary.classTotals).map(([cls, cnt]) => (
                  <span
                    key={cls}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700"
                  >
                    {cls} × {cnt}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
          <h3 className="mb-2.5 text-xs font-bold text-slate-800">
            {mediaTab === "video" ? "目前影格摘要" : "目前圖片摘要"}
          </h3>
          {currentSummary ? (
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">任務 / 模型</div>
                  <div className="mt-0.5 truncate font-semibold text-slate-800">
                    {currentSummary.task?.toUpperCase()} · {currentSummary.model_used}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">偵測數量</div>
                  <div className="mt-0.5 text-base font-bold text-blue-600">
                    {currentSummary.detection_count}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">前處理耗時</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-700">
                    {currentSummary.preprocess_ms} ms
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">YOLO 推論耗時</div>
                  <div className="mt-0.5 font-mono font-semibold text-emerald-700">
                    {currentSummary.inference_ms} ms
                  </div>
                </div>
              </div>

              {currentSummary.class_counts && Object.keys(currentSummary.class_counts).length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-500">
                    類別統計（點擊篩選明細）
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(currentSummary.class_counts).map(([cls, count]) => {
                      const activeFilter = detSearchText.trim().toLowerCase() === cls.toLowerCase();
                      return (
                        <button
                          key={cls}
                          onClick={() => setDetSearchText(activeFilter ? "" : cls)}
                          className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                            activeFilter
                              ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                              : "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                          }`}
                        >
                          {cls} × {count}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-400">尚未執行辨識。</p>
          )}
        </div>

        <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-200/75 bg-white/95 p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              <Crosshair className="h-3.5 w-3.5 text-amber-500" />
              物件明細 ({filteredDetections.length}/{currentSummary?.detections?.length || 0})
            </h3>
            {selectedDetIndex !== null && (
              <button
                onClick={() => {
                  setSelectedDetIndex(null);
                  setZoomFocus(false);
                }}
                className="text-[11px] font-medium text-amber-600 hover:underline"
              >
                清除定位
              </button>
            )}
          </div>

          {(currentSummary?.detections?.length || 0) > 0 && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                value={detSearchText}
                onChange={(e) => setDetSearchText(e.target.value)}
                placeholder="搜尋類別或編號定位..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1 pl-7 pr-6 text-[11px] text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {detSearchText && (
                <button
                  onClick={() => setDetSearchText("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
            {filteredDetections.map((det) => {
              const isSelected = selectedDetIndex === det.index;
              return (
                <div
                  key={det.index}
                  onClick={() => {
                    const next = isSelected ? null : det.index;
                    setSelectedDetIndex(next);
                    if (next !== null && mediaTab === "images" && viewMode === "grid") {
                      setViewMode("annotated");
                    }
                  }}
                  onMouseEnter={() => setHoveredDetIndex(det.index)}
                  onMouseLeave={() => setHoveredDetIndex(null)}
                  className={`cursor-pointer rounded-lg border p-2 transition ${
                    isSelected
                      ? "border-amber-400 bg-amber-50 ring-2 ring-amber-200 shadow-sm"
                      : "border-slate-200 bg-slate-50 hover:border-blue-300 hover:bg-blue-50/50"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold text-slate-800">
                      #{det.index} {det.cls_name}
                    </span>
                    <div className="flex items-center gap-1">
                      {isSelected && (
                        <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          定位中
                        </span>
                      )}
                      <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono font-semibold text-emerald-700">
                        {(det.conf * 100).toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-slate-500">
                    box: [{det.bbox.join(", ")}]
                  </div>
                  {det.has_mask && det.mask_area_px !== null && (
                    <div className="mt-0.5 font-mono text-[10px] text-indigo-600">
                      seg mask 面積: {det.mask_area_px} px²
                    </div>
                  )}
                </div>
              );
            })}
            {(!currentSummary?.detections || currentSummary.detections.length === 0) && (
              <p className="text-slate-400">無偵測物件。</p>
            )}
            {currentSummary?.detections &&
              currentSummary.detections.length > 0 &&
              filteredDetections.length === 0 && (
                <p className="text-slate-400">找不到符合「{detSearchText}」的物件。</p>
              )}
          </div>
        </div>
      </div>
    </div>
  );
};
