import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Cpu,
  Film,
  GripHorizontal,
  Image as ImageIcon,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { api, createQuickVideoSocket } from "../api/client";
import {
  ImageMediaTab,
  ImageOutputStage,
  ImageQueueItem,
  ImageViewMode,
} from "../components/ImageOutputStage";
import { ImageWorkflowPalette } from "../components/ImageWorkflowPalette";
import { ImagePaletteBlock, ImageWorkflowNodeKind } from "../components/WorkflowTypes";
import {
  ImageModelsResponse,
  ImageOpCatalogItem,
  ImageOpInstance,
  QuickVideoFramePayload,
  QuickVideoSummary,
} from "../types";

const VIDEO_EXT_RE = /\.(mp4|avi|mov|mkv|wmv|m4v|webm)$/i;

export const ImageStudio: React.FC = () => {
  const [catalog, setCatalog] = useState<ImageModelsResponse | null>(null);
  const [mediaTab, setMediaTab] = useState<ImageMediaTab>("images");
  const [activeNode, setActiveNode] = useState<ImageWorkflowNodeKind>("input");
  const [activeOpUid, setActiveOpUid] = useState<string | null>(null);

  // Drag & Drop state from Palette or Reorder
  const [draggingBlock, setDraggingBlock] = useState<ImagePaletteBlock | null>(null);
  const [hoverStage, setHoverStage] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  // Multi-image queue
  const [imageQueue, setImageQueue] = useState<ImageQueueItem[]>([]);
  const [activeImageId, setActiveImageId] = useState<string | null>(null);

  // Video / Stream source
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string>("");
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

  // Image processing pipeline
  const [ops, setOps] = useState<ImageOpInstance[]>([]);

  // Output & execution state
  const [viewMode, setViewMode] = useState<ImageViewMode>("annotated");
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
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setVideoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  // Live-sync filter/threshold changes while quick-video stream is running/paused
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

  // Replay timer for completed video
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

  const addOp = (opKey: string) => {
    const schema = opsCatalogMap[opKey];
    if (!schema) return;
    const defaults: Record<string, number | boolean> = {};
    Object.entries(schema.params).forEach(([k, v]) => {
      defaults[k] = v.default;
    });
    const uid = `${opKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setOps((prev) => [
      ...prev,
      {
        uid,
        op: opKey,
        label: schema.label,
        enabled: true,
        params: defaults,
      },
    ]);
    setActiveNode("preprocess");
    setActiveOpUid(uid);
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

  const handleAddPaletteBlock = (block: ImagePaletteBlock) => {
    if (block.category === "input") {
      setMediaTab(block.mediaTab);
      if (block.presetUri !== undefined) {
        setVideoFile(null);
        setVideoSourceUri(block.presetUri);
      }
      setActiveNode("input");
      setStatusNotice(`已切換來源節點：${block.label}`);
      return;
    }
    if (block.category === "preprocess") {
      addOp(block.op);
      setStatusNotice(`已串接前處理濾鏡：${block.label}`);
      return;
    }
    if (block.category === "model") {
      if (block.mode === "custom" && block.modelPath) {
        setModelMode("custom");
        setCustomModelPath(block.modelPath);
      } else {
        setModelMode("preset");
        if (block.family) setFamily(block.family);
        if (block.task) setTask(block.task);
        if (block.size) setSize(block.size);
      }
      setActiveNode("model");
      setStatusNotice(`已選擇模型積木：${block.label}`);
    }
  };

  const handleDropPaletteOrFile = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setHoverStage(null);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFilesSelected(e.dataTransfer.files, true);
      setActiveNode("input");
      setDraggingBlock(null);
      return;
    }
    let block: ImagePaletteBlock | null = draggingBlock;
    if (!block) {
      try {
        const raw = e.dataTransfer.getData("text/plain");
        if (raw) block = JSON.parse(raw) as ImagePaletteBlock;
      } catch {
        // ignore invalid payload
      }
    }
    setDraggingBlock(null);
    if (block) {
      handleAddPaletteBlock(block);
    }
  };

  const handleCancelPreview = () => previewAbortRef.current?.abort();

  const handlePreviewFilters = async () => {
    if (imageQueue.length === 0) {
      setErrorMsg("請先在步驟 1 上傳至少一張圖片");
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

  const handlePredictImages = async () => {
    if (imageQueue.length === 0) {
      setErrorMsg("請先在步驟 1 上傳至少一張圖片");
      return;
    }
    if (!activeModelName) {
      setErrorMsg("請先在步驟 3 選擇 YOLO 模型");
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

  const handleStartVideo = async () => {
    if (!videoFile && !videoSourceUri.trim()) {
      setErrorMsg("請先在步驟 1 上傳影片檔或輸入攝影機 / RTSP");
      return;
    }
    if (!activeModelName) {
      setErrorMsg("請先在步驟 3 選擇 YOLO 模型");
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
    if (cmd.action === "pause") setVideoState("paused");
    else if (cmd.action === "resume") setVideoState("running");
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

  const batchSummary = useMemo(() => {
    const completed = imageQueue.filter((x) => x.result);
    const totalDetections = completed.reduce((acc, x) => acc + (x.result?.detection_count || 0), 0);
    const classTotals: Record<string, number> = {};
    const classImageCounts: Record<string, number> = {};
    for (const item of completed) {
      for (const [k, v] of Object.entries(item.result?.class_counts || {})) {
        classTotals[k] = (classTotals[k] || 0) + v;
        if (v > 0) classImageCounts[k] = (classImageCounts[k] || 0) + 1;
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
    () => (currentSummary?.detections || []).find((d) => d.index === selectedDetIndex) || null,
    [currentSummary, selectedDetIndex]
  );

  const hoveredDetection = useMemo(
    () => (currentSummary?.detections || []).find((d) => d.index === hoveredDetIndex) || null,
    [currentSummary, hoveredDetIndex]
  );

  const filteredDetections = useMemo(() => {
    const list = currentSummary?.detections || [];
    const q = detSearchText.trim().toLowerCase();
    if (!q) return list;
    return list.filter((d) => d.cls_name.toLowerCase().includes(q) || `#${d.index}`.includes(q));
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

  const enabledOpsCount = ops.filter((o) => o.enabled).length;
  const focusedOp = ops.find((o) => o.uid === activeOpUid) || ops[0] || null;

  return (
    <div className="flex h-full flex-col gap-3 p-4" translate="no">
      {/* Top Studio Workflow Control Ribbon */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-full border border-zinc-200/80 bg-zinc-100/80 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setMediaTab("images");
                setActiveNode("input");
              }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition ${
                mediaTab === "images" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5 text-indigo-600" />
              <span>圖片批次實驗</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaTab("video");
                setActiveNode("input");
                if (viewMode === "grid") setViewMode("annotated");
              }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition ${
                mediaTab === "video" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
              }`}
            >
              <Film className="h-3.5 w-3.5 text-indigo-600" />
              <span>影片 / 串流辨識</span>
            </button>
          </div>
          <span className="hidden font-mono text-[11px] text-zinc-400 md:inline">
            {mediaTab === "images"
              ? `${imageQueue.length} 張圖片`
              : videoFile?.name || videoSourceUri || "未選擇影片"}
            {" · "}
            {enabledOpsCount} 前處理 · {activeModelName.split(/[\\/]/).pop()}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {mediaTab === "images" ? (
            <>
              {loadingPreview ? (
                <button
                  key="btn-cancel-preview"
                  type="button"
                  onClick={handleCancelPreview}
                  className="flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 font-semibold text-rose-700"
                >
                  <Square className="h-3 w-3" />
                  <span>
                    停止預覽 ({previewProgress?.current ?? 0}/{previewProgress?.total ?? imageQueue.length})
                  </span>
                </button>
              ) : (
                <button
                  key="btn-preview"
                  type="button"
                  onClick={handlePreviewFilters}
                  disabled={imageQueue.length === 0 || isPredicting}
                  className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-45"
                >
                  <Wand2 className="h-3.5 w-3.5 text-indigo-600" />
                  <span>預覽前處理</span>
                </button>
              )}

              {isPredicting ? (
                <button
                  key="btn-cancel-predict"
                  type="button"
                  onClick={handleCancelPredict}
                  className="flex items-center gap-1 rounded-full bg-rose-600 px-4 py-1.5 font-semibold text-white hover:bg-rose-700"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>
                    停止辨識 ({batchProgress?.current ?? 0}/{batchProgress?.total ?? imageQueue.length})
                  </span>
                </button>
              ) : (
                <button
                  key="btn-start-predict"
                  type="button"
                  onClick={handlePredictImages}
                  disabled={imageQueue.length === 0}
                  className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-45"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>開始 YOLO 辨識</span>
                </button>
              )}
            </>
          ) : isVideoBusy ? (
            <button
              key="btn-stop-video"
              type="button"
              onClick={handleCancelPredict}
              className="flex items-center gap-1.5 rounded-full bg-rose-600 px-4 py-1.5 font-semibold text-white hover:bg-rose-700"
            >
              <Square className="h-3.5 w-3.5" />
              <span>停止辨識</span>
            </button>
          ) : (
            <button
              key="btn-start-video"
              type="button"
              onClick={handleStartVideo}
              disabled={!videoFile && !videoSourceUri.trim()}
              className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-45"
            >
              <Play className="h-3.5 w-3.5" />
              <span>開始影片辨識</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 3-Pane Workflow Grid */}
      <div className="grid flex-1 grid-cols-12 gap-3.5 overflow-hidden">
        {/* Left: Draggable Image Feature Palette */}
        <ImageWorkflowPalette
          catalog={catalog}
          activeModelName={activeModelName}
          onAddBlock={handleAddPaletteBlock}
          onDragStartBlock={setDraggingBlock}
        />

        {/* Center: Optical Spine Visual Pipeline + Inline Focused Node Controls */}
        <main
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDropPaletteOrFile}
          className="studio-panel col-span-4 flex flex-col overflow-y-auto p-4"
          style={{
            backgroundImage: "radial-gradient(rgba(148,163,184,0.28) 1px, transparent 1px)",
            backgroundSize: "18px 18px",
          }}
        >
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-xs font-extrabold tracking-tight text-slate-900">
                OPTICAL IMAGE PIPELINE
              </h2>
              <p className="text-[10px] text-slate-400">點選步驟展開微調，或從左側拖拉積木串接</p>
            </div>
          </div>

          <div className="relative space-y-3 pb-4 pl-8">
            <div className="pointer-events-none absolute bottom-8 left-[13px] top-5 w-0.5 rounded-full bg-gradient-to-b from-sky-400 via-blue-500 to-slate-700 opacity-50" />

            {/* Step 1: Media Input Node */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  activeNode === "input"
                    ? "border-blue-600 bg-slate-900 text-blue-300 ring-4 ring-blue-500/15"
                    : imageQueue.length > 0 || videoFile || videoSourceUri.trim()
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                01
              </span>
              <div
                onClick={() => setActiveNode("input")}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("input");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={handleDropPaletteOrFile}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  activeNode === "input"
                    ? "border-blue-500 ring-2 ring-blue-500/20"
                    : hoverStage === "input" || draggingBlock?.category === "input"
                    ? "border-sky-400 bg-sky-50/40 ring-2 ring-sky-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    {mediaTab === "images" ? <ImageIcon className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-zinc-900">
                      1. {mediaTab === "images" ? "批次圖片輸入" : "影片 / 串流輸入"}
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {mediaTab === "images"
                        ? imageQueue.length > 0
                          ? `已載入 ${imageQueue.length} 張圖片`
                          : "點擊上傳或拖曳多張圖片"
                        : videoFile?.name || videoSourceUri || "請上傳影片或輸入 Webcam/RTSP"}
                    </div>
                  </div>
                </div>
                {mediaTab === "images" && imageQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearAllImages();
                    }}
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    清空
                  </button>
                )}
              </div>

              {activeNode === "input" && (
                <div className="mt-3 space-y-2.5 border-t border-zinc-100 pt-2.5 text-xs" onClick={(e) => e.stopPropagation()}>
                  {mediaTab === "images" ? (
                    <>
                      <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-indigo-300 bg-indigo-50/25 px-3 py-3 text-center transition hover:border-indigo-500">
                        <Upload className="mb-1 h-4 w-4 text-indigo-500" />
                        <span className="font-semibold text-zinc-800">點擊或拖曳多張圖片到此加入</span>
                        <span className="text-[10px] text-zinc-400">JPG / PNG / WebP</span>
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
                        <div className="flex flex-wrap gap-1.5">
                          {imageQueue.map((item) => (
                            <div
                              key={item.id}
                              onClick={() => setActiveImageId(item.id)}
                              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] ${
                                activeImage?.id === item.id
                                  ? "border-indigo-500 bg-indigo-50 font-semibold text-indigo-800"
                                  : "border-zinc-200 bg-zinc-50 text-zinc-600"
                              }`}
                            >
                              <span className="max-w-[110px] truncate">{item.file.name}</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeImageItem(item.id);
                                }}
                                className="text-zinc-400 hover:text-rose-600"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="space-y-2">
                      <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-indigo-300 bg-indigo-50/25 px-3 py-3 text-center transition hover:border-indigo-500">
                        <Film className="mb-1 h-4 w-4 text-indigo-500" />
                        <span className="font-semibold text-zinc-800">
                          {videoFile ? videoFile.name : "點擊或拖曳影片檔至此"}
                        </span>
                        <span className="text-[10px] text-zinc-400">MP4 / AVI / MOV / MKV</span>
                        <input
                          type="file"
                          accept="video/*"
                          className="hidden"
                          onChange={(e) => {
                            handleFilesSelected(e.target.files, false);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          value={videoSourceUri}
                          onChange={(e) => {
                            setVideoSourceUri(e.target.value);
                            if (e.target.value.trim()) setVideoFile(null);
                          }}
                          placeholder="攝影機索引 0 或 rtsp://..."
                          className="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px] text-zinc-800"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setVideoFile(null);
                            setVideoSourceUri("0");
                          }}
                          className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                        >
                          <Camera className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Webcam</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
            </div>

            {/* Step 2: Preprocessing Pipeline Node */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  activeNode === "preprocess"
                    ? "border-indigo-600 bg-slate-900 text-indigo-300 ring-4 ring-indigo-500/15"
                    : enabledOpsCount > 0
                    ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                02
              </span>
              <div
                onClick={() => setActiveNode("preprocess")}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("preprocess");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={handleDropPaletteOrFile}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  activeNode === "preprocess"
                    ? "border-indigo-500 ring-2 ring-indigo-500/20"
                    : hoverStage === "preprocess" || draggingBlock?.category === "preprocess"
                    ? "border-indigo-400 bg-indigo-50/40 ring-2 ring-indigo-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <SlidersHorizontal className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-zinc-900">
                      2. 影像前處理管線（可拖拉排序）
                    </div>
                    <div className="text-[10px] text-zinc-500">
                      {enabledOpsCount > 0
                        ? `套用 ${enabledOpsCount} 項處理後送入 YOLO`
                        : "未加入濾鏡 · 直接使用原圖"}
                    </div>
                  </div>
                </div>
                {ops.length > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOps([]);
                      setActiveOpUid(null);
                    }}
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium text-rose-600 hover:bg-rose-50"
                  >
                    清空
                  </button>
                )}
              </div>

              {/* Draggable pipeline chips */}
              {ops.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {ops.map((item, idx) => {
                    const isFocus = focusedOp?.uid === item.uid;
                    return (
                      <div
                        key={item.uid}
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setDragIndex(idx);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onDrop={(e) => {
                          e.stopPropagation();
                          if (dragIndex !== null && dragIndex !== idx) {
                            moveOp(dragIndex, idx);
                          }
                          setDragIndex(null);
                        }}
                        onDragEnd={() => setDragIndex(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveNode("preprocess");
                          setActiveOpUid(item.uid);
                        }}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          isFocus
                            ? "border-indigo-500 bg-indigo-600 text-white shadow-xs"
                            : item.enabled
                            ? "border-indigo-200 bg-indigo-50 text-indigo-800"
                            : "border-zinc-200 bg-zinc-50 text-zinc-400 line-through"
                        }`}
                      >
                        <GripHorizontal className="h-3 w-3 cursor-grab opacity-70" />
                        <span className="font-mono text-[10px]">#{idx + 1}</span>
                        <span>{item.label}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOps((prev) => prev.filter((o) => o.uid !== item.uid));
                          }}
                          className="ml-0.5 rounded-full p-0.5 opacity-70 hover:opacity-100"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="mt-2.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 px-3 py-2 text-center text-[10px] text-zinc-400">
                  從左側「影像前處理濾鏡」拖入積木至此串接順序
                </div>
              )}

              {/* Focused filter sliders inside Node 2 */}
              {activeNode === "preprocess" && focusedOp && (
                <div
                  className="mt-3 space-y-2 rounded-xl border border-zinc-200 bg-zinc-50/80 p-2.5 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 font-bold text-zinc-800">
                      <input
                        type="checkbox"
                        checked={focusedOp.enabled}
                        onChange={(e) =>
                          setOps((prev) =>
                            prev.map((o) =>
                              o.uid === focusedOp.uid ? { ...o, enabled: e.target.checked } : o
                            )
                          )
                        }
                        className="h-3.5 w-3.5 accent-indigo-600"
                      />
                      <span>微調：{focusedOp.label}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setOps((prev) => prev.filter((o) => o.uid !== focusedOp.uid))}
                      className="text-rose-500 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {Object.entries(opsCatalogMap[focusedOp.op]?.params || {}).map(([pk, ps]) => {
                    const val = focusedOp.params[pk] ?? ps.default;
                    if (ps.type === "bool") {
                      return (
                        <label key={pk} className="flex items-center gap-2 text-[11px] text-zinc-700">
                          <input
                            type="checkbox"
                            checked={Boolean(val)}
                            onChange={(e) => updateOpParam(focusedOp.uid, pk, e.target.checked)}
                            className="h-3.5 w-3.5 accent-indigo-600"
                          />
                          <span>{ps.label}</span>
                        </label>
                      );
                    }
                    return (
                      <div key={pk}>
                        <div className="flex items-center justify-between text-[11px] text-zinc-600">
                          <span>{ps.label}</span>
                          <span className="font-mono font-bold text-indigo-700">{String(val)}</span>
                        </div>
                        <input
                          type="range"
                          min={ps.min ?? 0}
                          max={ps.max ?? 100}
                          step={ps.step ?? 1}
                          value={Number(val)}
                          onChange={(e) =>
                            updateOpParam(
                              focusedOp.uid,
                              pk,
                              ps.type === "int"
                                ? parseInt(e.target.value, 10)
                                : parseFloat(e.target.value)
                            )
                          }
                          className="w-full accent-indigo-600"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            </div>

            {/* Step 3: YOLO Model & Thresholds Node */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  activeNode === "model"
                    ? "border-blue-600 bg-slate-900 text-blue-300 ring-4 ring-blue-500/15"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                03
              </span>
              <div
                onClick={() => setActiveNode("model")}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("model");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={handleDropPaletteOrFile}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  activeNode === "model"
                    ? "border-blue-500 ring-2 ring-blue-500/20"
                    : hoverStage === "model" || draggingBlock?.category === "model"
                    ? "border-slate-500 bg-slate-50 ring-2 ring-slate-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-zinc-900 text-white">
                    <Cpu className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                      <span>3. YOLO AI 模型與門檻</span>
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-700">
                        {activeModelName.split(/[\\/]/).pop()}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-zinc-500">
                      {modelMode === "preset" ? task.toUpperCase() : "CUSTOM"} · conf {conf} · iou {iou} · {imgsz}px
                    </div>
                  </div>
                </div>
              </div>

              {activeNode === "model" && (
                <div className="mt-3 space-y-2.5 border-t border-zinc-100 pt-2.5 text-xs" onClick={(e) => e.stopPropagation()}>
                  <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-100 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setModelMode("preset")}
                      className={`rounded-full px-3 py-0.5 font-semibold ${
                        modelMode === "preset" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                      }`}
                    >
                      預設模型 (det / seg)
                    </button>
                    <button
                      type="button"
                      onClick={() => setModelMode("custom")}
                      className={`rounded-full px-3 py-0.5 font-semibold ${
                        modelMode === "custom" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                      }`}
                    >
                      本機 .pt 權重
                    </button>
                  </div>

                  {modelMode === "preset" ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={family}
                          onChange={(e) => setFamily(e.target.value)}
                          className="rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs"
                        >
                          {(catalog?.presets.families || ["yolo11", "yolov8"]).map((f) => (
                            <option key={f} value={f}>
                              {f.toUpperCase()}
                            </option>
                          ))}
                        </select>
                        <div className="grid grid-cols-2 gap-1">
                          {(["det", "seg"] as const).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setTask(t)}
                              className={`rounded-lg border py-1 font-semibold uppercase ${
                                task === t
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                                  : "border-zinc-200 bg-white text-zinc-600"
                              }`}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {(catalog?.presets.sizes || [{ id: "n" }, { id: "s" }, { id: "m" }, { id: "l" }, { id: "x" }]).map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setSize(s.id)}
                            className={`rounded-lg border py-1 font-mono font-bold uppercase ${
                              size === s.id
                                ? "border-zinc-900 bg-zinc-900 text-white"
                                : "border-zinc-200 bg-white text-zinc-600"
                            }`}
                          >
                            {s.id}
                          </button>
                        ))}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-zinc-500">
                        <span className="font-mono">{resolvedPresetModelName}</span>
                        <span>{isLocalCached ? "✓ 本機已快取" : "執行時自動下載"}</span>
                      </div>
                    </div>
                  ) : (
                    <input
                      value={customModelPath}
                      onChange={(e) => setCustomModelPath(e.target.value)}
                      placeholder="輸入本機 .pt 模型路徑"
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-[11px]"
                    />
                  )}

                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <div>
                      <div className="mb-0.5 text-[10px] text-zinc-500">Conf {conf}</div>
                      <input
                        type="range"
                        min="0.05"
                        max="0.95"
                        step="0.05"
                        value={conf}
                        onChange={(e) => setConf(parseFloat(e.target.value))}
                        className="w-full accent-indigo-600"
                      />
                    </div>
                    <div>
                      <div className="mb-0.5 text-[10px] text-zinc-500">IoU {iou}</div>
                      <input
                        type="range"
                        min="0.1"
                        max="0.95"
                        step="0.05"
                        value={iou}
                        onChange={(e) => setIou(parseFloat(e.target.value))}
                        className="w-full accent-indigo-600"
                      />
                    </div>
                    <div>
                      <div className="mb-0.5 text-[10px] text-zinc-500">尺寸</div>
                      <select
                        value={imgsz}
                        onChange={(e) => setImgsz(parseInt(e.target.value, 10))}
                        className="w-full rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[11px]"
                      >
                        {[320, 480, 640, 960].map((v) => (
                          <option key={v} value={v}>
                            {v}px
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              )}
            </div>
            </div>
          </div>
        </main>

        {/* Right: Visual Output Stage & Interactive Spotlight Detections */}
        <ImageOutputStage
          mediaTab={mediaTab}
          viewMode={viewMode}
          onChangeViewMode={setViewMode}
          gridLayer={gridLayer}
          onChangeGridLayer={setGridLayer}
          gridClassFilter={gridClassFilter}
          onChangeGridClassFilter={setGridClassFilter}
          imageQueue={imageQueue}
          activeImage={activeImage}
          activeImageIndex={activeImageIndex}
          onSelectImageId={setActiveImageId}
          batchSummary={batchSummary}
          videoPreviewUrl={videoPreviewUrl}
          videoSessionId={videoSessionId}
          videoState={videoState}
          videoFrame={videoFrame}
          videoSummary={videoSummary}
          isVideoBusy={isVideoBusy}
          isVideoReplayReady={isVideoReplayReady}
          activeReplayFrame={activeReplayFrame}
          replayIdx={replayIdx}
          replayPlaying={replayPlaying}
          replaySpeed={replaySpeed}
          onSetReplayIdx={(idx) => {
            setReplayPlaying(false);
            setReplayIdx(idx);
          }}
          onToggleReplayPlay={() => {
            if (videoSummary && replayIdx >= videoSummary.processed_frames - 1) setReplayIdx(0);
            setReplayPlaying((p) => !p);
          }}
          onSetReplaySpeed={setReplaySpeed}
          onSendVideoCmd={sendVideoCmd}
          currentSummary={currentSummary}
          task={task}
          statusNotice={statusNotice}
          errorMsg={errorMsg}
          selectedDetIndex={selectedDetIndex}
          hoveredDetIndex={hoveredDetIndex}
          selectedDetection={selectedDetection}
          hoveredDetection={hoveredDetection}
          filteredDetections={filteredDetections}
          detSearchText={detSearchText}
          onChangeDetSearchText={setDetSearchText}
          onSelectDetIndex={(idx) => {
            setSelectedDetIndex(idx);
            if (idx === null) setZoomFocus(false);
          }}
          onHoverDetIndex={setHoveredDetIndex}
          zoomFocus={zoomFocus}
          onToggleZoomFocus={() => setZoomFocus((v) => !v)}
          zoomTransformStyle={zoomTransformStyle}
          onDownloadResult={handleDownloadResult}
        />
      </div>
    </div>
  );
};
