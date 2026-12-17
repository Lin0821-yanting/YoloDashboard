import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Download,
  Film,
  ImagePlus,
  MousePointer,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { ViewfinderReticles } from "../components/ViewfinderReticles";
import {
  DatasetBox,
  DatasetItemRecord,
  DatasetRecord,
  RunRecord,
  VideoRecord,
} from "../types";

interface ClassStyle {
  hex: string;
  fillRgba: string;
  dotClass: string;
  badgeClass: string;
}

const CLASS_PALETTE: ClassStyle[] = [
  {
    hex: "#2563eb",
    fillRgba: "rgba(37, 99, 235, 0.16)",
    dotClass: "bg-blue-600",
    badgeClass: "border-blue-200 bg-blue-50 text-blue-800",
  },
  {
    hex: "#e11d48",
    fillRgba: "rgba(225, 29, 72, 0.16)",
    dotClass: "bg-rose-600",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-800",
  },
  {
    hex: "#059669",
    fillRgba: "rgba(5, 150, 105, 0.16)",
    dotClass: "bg-emerald-600",
    badgeClass: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  {
    hex: "#d97706",
    fillRgba: "rgba(217, 119, 6, 0.16)",
    dotClass: "bg-amber-600",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-800",
  },
  {
    hex: "#7c3aed",
    fillRgba: "rgba(124, 58, 237, 0.16)",
    dotClass: "bg-violet-600",
    badgeClass: "border-violet-200 bg-violet-50 text-violet-800",
  },
  {
    hex: "#0891b2",
    fillRgba: "rgba(8, 145, 178, 0.16)",
    dotClass: "bg-cyan-600",
    badgeClass: "border-cyan-200 bg-cyan-50 text-cyan-800",
  },
  {
    hex: "#c026d3",
    fillRgba: "rgba(192, 38, 211, 0.16)",
    dotClass: "bg-fuchsia-600",
    badgeClass: "border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800",
  },
  {
    hex: "#ea580c",
    fillRgba: "rgba(234, 88, 12, 0.16)",
    dotClass: "bg-orange-600",
    badgeClass: "border-orange-200 bg-orange-50 text-orange-800",
  },
];

function getClassStyle(classId: number): ClassStyle {
  return CLASS_PALETTE[Math.abs(classId) % CLASS_PALETTE.length];
}

type ResizeHandle = "nw" | "ne" | "sw" | "se";

type DragState =
  | { mode: "draw"; startX: number; startY: number; curX: number; curY: number }
  | {
      mode: "move";
      boxId: string;
      startX: number;
      startY: number;
      initBox: DatasetBox;
    }
  | {
      mode: "resize";
      boxId: string;
      handle: ResizeHandle;
      initX1: number;
      initY1: number;
      initX2: number;
      initY2: number;
    };

const CLASS_PRESETS = [
  { label: "環境清潔", classes: ["person", "waste", "bag", "bottle", "box"] },
  { label: "工地職安", classes: ["person", "helmet", "no_helmet", "vest"] },
  { label: "交通運輸", classes: ["person", "car", "motorcycle", "bus", "truck"] },
  { label: "零售門店", classes: ["person", "shopping_cart", "handbag", "backpack"] },
];

export const DatasetStudio: React.FC = () => {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [items, setItems] = useState<DatasetItemRecord[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [itemFilter, setItemFilter] = useState<"all" | "unlabeled" | "labeled" | "train" | "val">(
    "all"
  );
  const [toolMode, setToolMode] = useState<"draw" | "select">("draw");
  const [activeClassId, setActiveClassId] = useState<number>(0);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [draftBoxes, setDraftBoxes] = useState<DatasetBox[]>([]);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoverNorm, setHoverNorm] = useState<{ x: number; y: number } | null>(null);

  const [savingStatus, setSavingStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [statusBanner, setStatusBanner] = useState<string>("");
  const [errorBanner, setErrorBanner] = useState<string>("");

  // Class editing
  const [newClassInput, setNewClassInput] = useState<string>("");
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [renamingText, setRenamingText] = useState<string>("");

  // AI Auto-Prelabel options
  const [modelPresets, setModelPresets] = useState<{ name: string; label: string; task: string }[]>(
    []
  );
  const [localModels, setLocalModels] = useState<{ name: string; path: string }[]>([]);
  const [prelabelModel, setPrelabelModel] = useState<string>("yolo11n.pt");
  const [prelabelConf, setPrelabelConf] = useState<number>(0.25);
  const [prelabelAddClasses, setPrelabelAddClasses] = useState<boolean>(true);
  const [busyPrelabel, setBusyPrelabel] = useState<boolean>(false);

  // Create dataset modal
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [newDsName, setNewDsName] = useState<string>("");
  const [newDsDesc, setNewDsDesc] = useState<string>("");
  const [newDsClasses, setNewDsClasses] = useState<string>("person, waste, bag, bottle");

  // Video frame extractor modal
  const [frameModalOpen, setFrameModalOpen] = useState<boolean>(false);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [sourceRunId, setSourceRunId] = useState<string>("");
  const [sourceVideos, setSourceVideos] = useState<VideoRecord[]>([]);
  const [sourceVideoId, setSourceVideoId] = useState<string>("");
  const [frameIntervalSec, setFrameIntervalSec] = useState<number>(1.0);
  const [frameMaxCount, setFrameMaxCount] = useState<number>(15);
  const [frameOnlyAlerts, setFrameOnlyAlerts] = useState<boolean>(false);
  const [frameAutoPrelabel, setFrameAutoPrelabel] = useState<boolean>(true);
  const [busyImportFrames, setBusyImportFrames] = useState<boolean>(false);

  // Canvas ResizeObserver dimensions
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 640, h: 480 });

  const currentDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) || null,
    [datasets, selectedDatasetId]
  );

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (itemFilter === "unlabeled") return it.box_count === 0;
      if (itemFilter === "labeled") return it.box_count > 0;
      if (itemFilter === "train") return it.split === "train";
      if (itemFilter === "val") return it.split === "val";
      return true;
    });
  }, [items, itemFilter]);

  const currentItem = useMemo(
    () => items.find((it) => it.id === selectedItemId) || null,
    [items, selectedItemId]
  );

  const currentFilteredIdx = useMemo(
    () => filteredItems.findIndex((it) => it.id === selectedItemId),
    [filteredItems, selectedItemId]
  );

  const refreshDatasets = useCallback(async (keepId?: string | null) => {
    const res = await api.listDatasets();
    setDatasets(res.datasets);
    setSelectedDatasetId((prev) => {
      const desired = keepId ?? prev;
      if (desired && res.datasets.some((d) => d.id === desired)) return desired;
      return res.datasets[0]?.id || null;
    });
  }, []);

  const loadDatasetItems = useCallback(async (dsId: string) => {
    const res = await api.listDatasetItems(dsId);
    setDatasets((prev) => prev.map((d) => (d.id === dsId ? res.dataset : d)));
    setItems(res.items);
    setSelectedItemId((prev) => {
      if (prev && res.items.some((it) => it.id === prev)) return prev;
      return res.items[0]?.id || null;
    });
  }, []);

  useEffect(() => {
    refreshDatasets().catch((e) => setErrorBanner(e instanceof Error ? e.message : String(e)));
    api
      .getProjectModels()
      .then((res) => {
        setModelPresets((res.preset_models || []).filter((m) => m.task === "detect"));
        setLocalModels(res.local_models || []);
      })
      .catch(() => {});
  }, [refreshDatasets]);

  useEffect(() => {
    if (!selectedDatasetId) {
      setItems([]);
      setSelectedItemId(null);
      return;
    }
    loadDatasetItems(selectedDatasetId).catch((e) =>
      setErrorBanner(e instanceof Error ? e.message : String(e))
    );
  }, [selectedDatasetId, loadDatasetItems]);

  // Sync draftBoxes cleanly when switching active image
  useEffect(() => {
    setDragState(null);
    setSelectedBoxId(null);
    setDraftBoxes(currentItem ? currentItem.annotations : []);
  }, [currentItem?.id, currentItem?.annotations]);

  useEffect(() => {
    if (!currentDataset) return;
    if (activeClassId >= currentDataset.classes.length) {
      setActiveClassId(0);
    }
  }, [currentDataset, activeClassId]);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cr = entry.contentRect;
        if (cr.width > 40 && cr.height > 40) {
          setStageBounds({ w: cr.width, h: cr.height });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [currentItem?.id]);

  const fittedSize = useMemo(() => {
    const iw = currentItem?.width || 640;
    const ih = currentItem?.height || 480;
    const maxW = Math.max(120, stageBounds.w - 28);
    const maxH = Math.max(120, stageBounds.h - 28);
    const scale = Math.min(maxW / iw, maxH / ih);
    return {
      w: Math.max(100, Math.floor(iw * scale)),
      h: Math.max(80, Math.floor(ih * scale)),
    };
  }, [currentItem?.width, currentItem?.height, stageBounds]);

  const persistItemChanges = useCallback(
    async (itemId: string, nextBoxes: DatasetBox[], nextSplit?: "train" | "val") => {
      setSavingStatus("saving");
      setErrorBanner("");
      try {
        const res = await api.updateDatasetItemAnnotations(itemId, {
          annotations: nextBoxes,
          split: nextSplit,
        });
        setItems((prev) => prev.map((it) => (it.id === itemId ? res.item : it)));
        setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
        setSavingStatus("saved");
      } catch (e) {
        setSavingStatus("idle");
        setErrorBanner(e instanceof Error ? e.message : String(e));
      }
    },
    []
  );

  const navigateItem = useCallback(
    (delta: number) => {
      if (filteredItems.length === 0) return;
      const idx = currentFilteredIdx >= 0 ? currentFilteredIdx : 0;
      const next = (idx + delta + filteredItems.length) % filteredItems.length;
      setSelectedItemId(filteredItems[next].id);
    },
    [filteredItems, currentFilteredIdx]
  );

  const handleDeleteBox = useCallback(
    (boxId: string) => {
      if (!currentItem) return;
      const next = draftBoxes.filter((b) => b.id !== boxId);
      setDraftBoxes(next);
      if (selectedBoxId === boxId) setSelectedBoxId(null);
      persistItemChanges(currentItem.id, next);
    },
    [currentItem, draftBoxes, selectedBoxId, persistItemChanges]
  );

  const handleCopyPreviousBoxes = useCallback(() => {
    if (!currentItem || filteredItems.length <= 1) return;
    const idx = currentFilteredIdx > 0 ? currentFilteredIdx : 1;
    const prevItem = filteredItems[idx - 1];
    if (!prevItem || prevItem.id === currentItem.id || prevItem.annotations.length === 0) {
      setStatusBanner("上一張影像沒有可複製的標註框");
      return;
    }
    const cloned: DatasetBox[] = prevItem.annotations.map((b) => ({
      ...b,
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      source: "manual",
      conf: null,
    }));
    setDraftBoxes(cloned);
    setSelectedBoxId(cloned[0]?.id || null);
    setStatusBanner(`已從「${prevItem.filename}」複製 ${cloned.length} 個標註框`);
    persistItemChanges(currentItem.id, cloned);
  }, [currentItem, filteredItems, currentFilteredIdx, persistItemChanges]);

  // Keyboard shortcuts for high-speed labeling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (createOpen || frameModalOpen) return;
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        navigateItem(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        navigateItem(1);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedBoxId) {
        e.preventDefault();
        handleDeleteBox(selectedBoxId);
      } else if (e.key === "Escape") {
        setDragState(null);
        setSelectedBoxId(null);
      } else if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopyPreviousBoxes();
      } else if (e.key.toLowerCase() === "w") {
        setToolMode("draw");
      } else if (e.key.toLowerCase() === "v") {
        setToolMode("select");
      } else if (/^[1-9]$/.test(e.key) && currentDataset) {
        const idx = Number(e.key) - 1;
        if (idx < currentDataset.classes.length) {
          setActiveClassId(idx);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    createOpen,
    frameModalOpen,
    navigateItem,
    selectedBoxId,
    handleDeleteBox,
    handleCopyPreviousBoxes,
    currentDataset,
  ]);

  const toNormCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!currentItem || e.button !== 0) return;
    const { x, y } = toNormCoords(e.clientX, e.clientY);
    if (toolMode === "select") {
      setSelectedBoxId(null);
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedBoxId(null);
    setDragState({ mode: "draw", startX: x, startY: y, curX: x, curY: y });
  };

  const handleBoxPointerDown = (e: React.PointerEvent<SVGRectElement>, box: DatasetBox) => {
    e.stopPropagation();
    if (e.button !== 0 || !svgRef.current) return;
    svgRef.current.setPointerCapture(e.pointerId);
    const { x, y } = toNormCoords(e.clientX, e.clientY);
    setSelectedBoxId(box.id);
    setDragState({
      mode: "move",
      boxId: box.id,
      startX: x,
      startY: y,
      initBox: { ...box },
    });
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent<SVGRectElement>,
    box: DatasetBox,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || !svgRef.current) return;
    svgRef.current.setPointerCapture(e.pointerId);
    setSelectedBoxId(box.id);
    setDragState({
      mode: "resize",
      boxId: box.id,
      handle,
      initX1: box.x_center - box.width / 2,
      initY1: box.y_center - box.height / 2,
      initX2: box.x_center + box.width / 2,
      initY2: box.y_center + box.height / 2,
    });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const { x, y } = toNormCoords(e.clientX, e.clientY);
    setHoverNorm({ x, y });
    if (!dragState) return;

    if (dragState.mode === "draw") {
      setDragState({ ...dragState, curX: x, curY: y });
      return;
    }

    if (dragState.mode === "move") {
      const dx = x - dragState.startX;
      const dy = y - dragState.startY;
      const halfW = dragState.initBox.width / 2;
      const halfH = dragState.initBox.height / 2;
      const nextXc = Math.max(halfW, Math.min(1 - halfW, dragState.initBox.x_center + dx));
      const nextYc = Math.max(halfH, Math.min(1 - halfH, dragState.initBox.y_center + dy));
      setDraftBoxes((prev) =>
        prev.map((b) =>
          b.id === dragState.boxId ? { ...b, x_center: nextXc, y_center: nextYc } : b
        )
      );
      return;
    }

    if (dragState.mode === "resize") {
      const minSz = 0.012;
      let x1 = dragState.initX1;
      let y1 = dragState.initY1;
      let x2 = dragState.initX2;
      let y2 = dragState.initY2;
      if (dragState.handle.includes("w")) x1 = Math.min(x2 - minSz, x);
      if (dragState.handle.includes("e")) x2 = Math.max(x1 + minSz, x);
      if (dragState.handle.includes("n")) y1 = Math.min(y2 - minSz, y);
      if (dragState.handle.includes("s")) y2 = Math.max(y1 + minSz, y);
      x1 = Math.max(0, x1);
      y1 = Math.max(0, y1);
      x2 = Math.min(1, x2);
      y2 = Math.min(1, y2);
      const nextXc = (x1 + x2) / 2;
      const nextYc = (y1 + y2) / 2;
      const nextW = x2 - x1;
      const nextH = y2 - y1;
      setDraftBoxes((prev) =>
        prev.map((b) =>
          b.id === dragState.boxId
            ? { ...b, x_center: nextXc, y_center: nextYc, width: nextW, height: nextH }
            : b
        )
      );
    }
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragState || !currentItem) {
      setDragState(null);
      return;
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (dragState.mode === "draw") {
      const x1 = Math.min(dragState.startX, dragState.curX);
      const x2 = Math.max(dragState.startX, dragState.curX);
      const y1 = Math.min(dragState.startY, dragState.curY);
      const y2 = Math.max(dragState.startY, dragState.curY);
      const w = x2 - x1;
      const h = y2 - y1;
      setDragState(null);
      if (w >= 0.01 && h >= 0.01) {
        const newBox: DatasetBox = {
          id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          class_id: activeClassId,
          x_center: Number(((x1 + x2) / 2).toFixed(6)),
          y_center: Number(((y1 + y2) / 2).toFixed(6)),
          width: Number(w.toFixed(6)),
          height: Number(h.toFixed(6)),
          source: "manual",
          conf: null,
        };
        const next = [...draftBoxes, newBox];
        setDraftBoxes(next);
        setSelectedBoxId(newBox.id);
        persistItemChanges(currentItem.id, next);
      }
      return;
    }

    setDragState(null);
    persistItemChanges(currentItem.id, draftBoxes);
  };

  const handleCreateDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDsName.trim();
    if (!trimmed) {
      setErrorBanner("請輸入資料集名稱");
      return;
    }
    const parsedClasses = newDsClasses
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      const res = await api.createDataset({
        name: trimmed,
        description: newDsDesc.trim(),
        classes: parsedClasses.length > 0 ? parsedClasses : ["person"],
      });
      setCreateOpen(false);
      setNewDsName("");
      setNewDsDesc("");
      await refreshDatasets(res.dataset.id);
      setStatusBanner(`已建立資料集「${res.dataset.name}」`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteDataset = async () => {
    if (!currentDataset) return;
    if (!window.confirm(`確定要刪除資料集「${currentDataset.name}」及其所有圖片與標註？`)) return;
    try {
      await api.deleteDataset(currentDataset.id);
      setStatusBanner(`已刪除資料集「${currentDataset.name}」`);
      await refreshDatasets(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUploadImages = async (files: FileList | null) => {
    if (!currentDataset || !files || files.length === 0) return;
    setErrorBanner("");
    try {
      const res = await api.uploadDatasetImages(currentDataset.id, files, "auto");
      await loadDatasetItems(currentDataset.id);
      if (res.items[0]) setSelectedItemId(res.items[0].id);
      setStatusBanner(`已匯入 ${res.added} 張圖片至「${currentDataset.name}」`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const openFrameExtractor = async () => {
    setFrameModalOpen(true);
    setErrorBanner("");
    try {
      const res = await api.listRuns();
      const completedRuns = res.runs.filter((r) => r.status === "completed");
      setRuns(completedRuns);
      if (completedRuns[0]) {
        const rid = completedRuns[0].id;
        setSourceRunId(rid);
        const vr = await api.listRunVideos(rid, false);
        setSourceVideos(vr.videos);
        setSourceVideoId(vr.videos[0]?.id || "");
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportFrames = async () => {
    if (!currentDataset || !sourceVideoId) return;
    setBusyImportFrames(true);
    setErrorBanner("");
    try {
      const res = await api.importVideoFramesToDataset(currentDataset.id, {
        video_id: sourceVideoId,
        interval_sec: frameIntervalSec,
        max_frames: frameMaxCount,
        only_alerts: frameOnlyAlerts,
        prelabel: frameAutoPrelabel,
        model_name: prelabelModel,
        conf: prelabelConf,
      });
      setFrameModalOpen(false);
      await loadDatasetItems(currentDataset.id);
      if (res.items[0]) setSelectedItemId(res.items[0].id);
      setStatusBanner(`已從影片擷取 ${res.added} 張影格入資料集`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyImportFrames(false);
    }
  };

  const handleRunPrelabel = async (scope: "current" | "unlabeled") => {
    if (!currentDataset) return;
    if (scope === "current" && !currentItem) return;
    setBusyPrelabel(true);
    setErrorBanner("");
    try {
      const res = await api.prelabelDataset(currentDataset.id, {
        item_ids: scope === "current" && currentItem ? [currentItem.id] : undefined,
        model_name: prelabelModel,
        conf: prelabelConf,
        overwrite: scope === "current",
        add_missing_classes: prelabelAddClasses,
      });
      await loadDatasetItems(currentDataset.id);
      setStatusBanner(
        `AI 預標註完成：處理 ${res.processed} 張影像，產生 ${res.boxes_added} 個偵測框`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPrelabel(false);
    }
  };

  const handleAddClass = async () => {
    if (!currentDataset) return;
    const trimmed = newClassInput.trim();
    if (!trimmed) return;
    if (currentDataset.classes.includes(trimmed)) {
      const idx = currentDataset.classes.indexOf(trimmed);
      setActiveClassId(idx);
      setNewClassInput("");
      return;
    }
    const nextClasses = [...currentDataset.classes, trimmed];
    try {
      const res = await api.updateDataset(currentDataset.id, { classes: nextClasses });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
      setActiveClassId(res.dataset.classes.length - 1);
      setNewClassInput("");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCommitRenameClass = async (idx: number) => {
    if (!currentDataset) return;
    const trimmed = renamingText.trim();
    setRenamingIdx(null);
    if (!trimmed || trimmed === currentDataset.classes[idx]) return;
    const nextClasses = currentDataset.classes.map((c, i) => (i === idx ? trimmed : c));
    try {
      const res = await api.updateDataset(currentDataset.id, { classes: nextClasses });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
      await loadDatasetItems(currentDataset.id);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRemoveClass = async (delIdx: number) => {
    if (!currentDataset || currentDataset.classes.length <= 1) {
      setErrorBanner("資料集至少需保留 1 個物件類別");
      return;
    }
    const nextClasses = currentDataset.classes.filter((_, i) => i !== delIdx);
    const remap: Record<string, number> = {};
    currentDataset.classes.forEach((_, oldIdx) => {
      if (oldIdx < delIdx) remap[String(oldIdx)] = oldIdx;
      else if (oldIdx > delIdx) remap[String(oldIdx)] = oldIdx - 1;
    });
    try {
      const res = await api.updateDataset(currentDataset.id, {
        classes: nextClasses,
        class_remap: remap,
      });
      setDatasets((prev) => prev.map((d) => (d.id === res.dataset.id ? res.dataset : d)));
      if (activeClassId >= nextClasses.length) setActiveClassId(0);
      await loadDatasetItems(currentDataset.id);
      setStatusBanner(`已移除類別並同步重映射其餘標註框`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAutoSplit = async () => {
    if (!currentDataset) return;
    try {
      const res = await api.autoSplitDataset(currentDataset.id, 0.2);
      await loadDatasetItems(currentDataset.id);
      setStatusBanner(`已依 80/20 重新分配：Train ${res.train_count} 張 / Val ${res.val_count} 張`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-hidden px-4 py-3.5" translate="no">
      {/* Top Studio Action Bar */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200/80">
              <Database className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-extrabold text-slate-900">YOLO 資料集標註工作台</span>
          </div>

          <select
            value={selectedDatasetId || ""}
            onChange={(e) => setSelectedDatasetId(e.target.value || null)}
            className="rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold text-zinc-800"
          >
            {datasets.length === 0 && <option value="">尚無資料集（請先建立）</option>}
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name} · {ds.item_count} 張 / {ds.box_count} 框
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增資料集</span>
          </button>

          {currentDataset && (
            <button
              type="button"
              onClick={handleDeleteDataset}
              title="刪除此資料集與磁碟圖片"
              className="rounded-full border border-zinc-200 bg-white p-1.5 text-zinc-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Telemetry + AI Prelabel + Export */}
        {currentDataset && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-[11px] font-semibold text-zinc-700">
              已標 {currentDataset.labeled_count}/{currentDataset.item_count} · 總框{" "}
              {currentDataset.box_count} · T{currentDataset.train_count}/V{currentDataset.val_count}
            </span>

            {/* AI Pre-label Model Selector */}
            <div className="flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/70 px-2 py-1">
              <Wand2 className="h-3.5 w-3.5 text-indigo-600" />
              <select
                value={prelabelModel}
                onChange={(e) => setPrelabelModel(e.target.value)}
                className="bg-transparent text-[11px] font-semibold text-indigo-900 outline-none"
                title="選擇 AI 預標註 YOLO 模型"
              >
                {modelPresets.length === 0 && <option value="yolo11n.pt">yolo11n.pt</option>}
                {modelPresets.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                  </option>
                ))}
                {localModels.map((m) => (
                  <option key={m.path} value={m.path}>
                    本地: {m.name}
                  </option>
                ))}
              </select>
              <span className="text-[10px] text-indigo-500">conf</span>
              <input
                type="number"
                min={0.05}
                max={0.95}
                step={0.05}
                value={prelabelConf}
                onChange={(e) => setPrelabelConf(Number(e.target.value) || 0.25)}
                className="w-11 rounded bg-white px-1 py-0.5 text-center font-mono text-[10px] font-semibold text-indigo-900"
              />
              <button
                type="button"
                disabled={busyPrelabel || !currentItem}
                onClick={() => handleRunPrelabel("current")}
                className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[10px] font-bold text-white transition hover:bg-indigo-700 disabled:opacity-40"
                title="使用 YOLO 自動標記當前圖片（覆蓋目前這張框）"
              >
                {busyPrelabel ? "推論中..." : "預標目前這張"}
              </button>
              <button
                type="button"
                disabled={busyPrelabel || items.length === 0}
                onClick={() => handleRunPrelabel("unlabeled")}
                className="rounded-full border border-indigo-300 bg-white px-2.5 py-0.5 text-[10px] font-bold text-indigo-700 transition hover:bg-indigo-50 disabled:opacity-40"
                title="只為尚未標註框的圖片自動產生 YOLO 初始標註"
              >
                批次預標未標圖片
              </button>
            </div>

            <button
              type="button"
              onClick={handleAutoSplit}
              disabled={items.length === 0}
              title="依 80% Train / 20% Val 自動分配資料集切分"
              className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-40"
            >
              <Scissors className="h-3.5 w-3.5 text-amber-600" />
              <span>80/20 切分</span>
            </button>

            <a
              href={api.exportDatasetYoloUrl(currentDataset.id)}
              download
              className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:bg-emerald-700"
              title="匯出標準 YOLO 訓練格式 ZIP（images/ + labels/ + data.yaml + classes.txt）"
            >
              <Download className="h-3.5 w-3.5" />
              <span>匯出 YOLO ZIP</span>
            </a>
          </div>
        )}
      </div>

      {/* Feedback Banner */}
      {(statusBanner || errorBanner) && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-3.5 py-1.5 text-xs ${
            errorBanner
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-blue-200 bg-blue-50 text-blue-800"
          }`}
        >
          <span>{errorBanner || statusBanner}</span>
          <button
            type="button"
            onClick={() => {
              setStatusBanner("");
              setErrorBanner("");
            }}
            className="p-0.5 opacity-60 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Column Studio Body */}
      {!currentDataset ? (
        <div className="studio-panel flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
            <Database className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-base font-extrabold text-slate-900">
            建立您的第一個 YOLO 訓練資料集
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
            可上傳現場照片或直接從既有監視器執行批次擷取影格，使用模型一鍵預標註後人工拖拉微調框線，最後匯出標準{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px]">
              data.yaml + images/ + labels/
            </code>{" "}
            訓練壓縮包。
          </p>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-slate-900 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" />
            <span>立即建立資料集</span>
          </button>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12">
          {/* Left Column (3 cols): Import + Image Queue */}
          <div className="studio-panel flex min-h-0 flex-col overflow-hidden p-3 lg:col-span-3">
            <div className="flex flex-wrap gap-1.5 border-b border-zinc-100 pb-2.5">
              <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-2.5 py-2 text-[11px] font-bold text-white transition hover:bg-blue-700">
                <Upload className="h-3.5 w-3.5" />
                <span>上傳多張圖片</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleUploadImages(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                onClick={openFrameExtractor}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-2.5 py-2 text-[11px] font-bold text-zinc-800 transition hover:bg-zinc-50"
              >
                <Film className="h-3.5 w-3.5 text-indigo-600" />
                <span>從影片擷取影格</span>
              </button>
            </div>

            {/* Filter Tabs */}
            <div className="my-2 flex flex-wrap gap-1">
              {(
                [
                  ["all", `全部 (${items.length})`],
                  ["unlabeled", `未標 (${items.filter((i) => i.box_count === 0).length})`],
                  ["labeled", `已標 (${items.filter((i) => i.box_count > 0).length})`],
                  ["train", "Train"],
                  ["val", "Val"],
                ] as const
              ).map(([fid, label]) => (
                <button
                  key={fid}
                  type="button"
                  onClick={() => setItemFilter(fid)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                    itemFilter === fid
                      ? "bg-zinc-900 text-white"
                      : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Item Thumbnail List */}
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
              {filteredItems.length === 0 && (
                <div className="py-10 text-center text-xs text-zinc-400">
                  <ImagePlus className="mx-auto mb-2 h-6 w-6 opacity-50" />
                  <p>尚無符合條件的圖片，請先上傳圖片或從影片擷取影格。</p>
                </div>
              )}
              {filteredItems.map((it) => {
                const active = it.id === selectedItemId;
                return (
                  <div
                    key={it.id}
                    onClick={() => setSelectedItemId(it.id)}
                    className={`group flex cursor-pointer items-center gap-2 rounded-xl border p-1.5 text-xs transition ${
                      active
                        ? "border-blue-500 bg-blue-50/70 shadow-sm"
                        : "border-zinc-200/80 bg-zinc-50/50 hover:border-zinc-300 hover:bg-white"
                    }`}
                  >
                    <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg bg-[#0B0F17]">
                      <img
                        src={api.datasetItemImageUrl(it.id)}
                        alt={it.filename}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-semibold text-zinc-900">
                        {it.filename}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px]">
                        <span
                          className={`rounded px-1.5 py-0.2 font-mono font-bold uppercase ${
                            it.split === "val"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-200/80 text-slate-700"
                          }`}
                        >
                          {it.split}
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            it.box_count > 0 ? "text-emerald-700" : "text-zinc-400"
                          }`}
                        >
                          {it.box_count > 0 ? `${it.box_count} 框` : "未標註"}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteDatasetItem(it.id);
                        await loadDatasetItems(currentDataset.id);
                      }}
                      title="移除此圖片"
                      className="rounded p-1 text-zinc-300 opacity-0 transition group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Center Column (6 cols): Interactive BBox Canvas */}
          <div className="studio-panel flex min-h-0 flex-col overflow-hidden p-3 lg:col-span-6">
            {/* Canvas Top Controls */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setToolMode("draw")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                    toolMode === "draw"
                      ? "bg-slate-900 text-white"
                      : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                  }`}
                  title="畫框模式 [W]"
                >
                  <Square className="h-3 w-3" />
                  <span>畫框 [W]</span>
                </button>
                <button
                  type="button"
                  onClick={() => setToolMode("select")}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                    toolMode === "select"
                      ? "bg-slate-900 text-white"
                      : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                  }`}
                  title="選取 / 移動 / 縮放模式 [V]"
                >
                  <MousePointer className="h-3 w-3" />
                  <span>調整 [V]</span>
                </button>

                {currentItem && (
                  <div className="ml-1 flex items-center rounded-full border border-zinc-200 bg-zinc-50 p-0.5 text-[10px] font-bold">
                    {(["train", "val"] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => persistItemChanges(currentItem.id, draftBoxes, sp)}
                        className={`rounded-full px-2 py-0.5 uppercase transition ${
                          currentItem.split === sp
                            ? sp === "val"
                              ? "bg-amber-500 text-white"
                              : "bg-slate-900 text-white"
                            : "text-zinc-500 hover:text-zinc-800"
                        }`}
                      >
                        {sp}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {savingStatus !== "idle" && (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-600">
                    <Check className="h-3 w-3" />
                    {savingStatus === "saving" ? "儲存中..." : "已自動儲存"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleCopyPreviousBoxes}
                  disabled={!currentItem || filteredItems.length <= 1}
                  title="複製上一張圖片的標註框 [C]"
                  className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                >
                  <Copy className="h-3 w-3" />
                  <span>沿用前張框</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!currentItem || draftBoxes.length === 0) return;
                    setDraftBoxes([]);
                    setSelectedBoxId(null);
                    persistItemChanges(currentItem.id, []);
                  }}
                  disabled={!currentItem || draftBoxes.length === 0}
                  className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                >
                  清空本張
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => navigateItem(-1)}
                    disabled={filteredItems.length <= 1}
                    className="rounded-full border border-zinc-200 bg-white p-1 text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    title="上一張 [←]"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="font-mono text-[10px] text-zinc-500">
                    {currentFilteredIdx >= 0 ? `${currentFilteredIdx + 1}/${filteredItems.length}` : "0/0"}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigateItem(1)}
                    disabled={filteredItems.length <= 1}
                    className="rounded-full border border-zinc-200 bg-white p-1 text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    title="下一張 [→]"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Active Class Quick Strip */}
            <div className="mb-2 flex flex-wrap items-center gap-1">
              <span className="mr-1 text-[10px] font-bold text-zinc-400">目前畫筆類別：</span>
              {currentDataset.classes.map((cname, cid) => {
                const st = getClassStyle(cid);
                const active = activeClassId === cid;
                return (
                  <button
                    key={`${cid}-${cname}`}
                    type="button"
                    onClick={() => setActiveClassId(cid)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition ${
                      active
                        ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                        : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                    }`}
                    title={`快捷鍵 [${cid + 1}] 切換至此類別`}
                  >
                    <span className={`h-2 w-2 rounded-full ${st.dotClass}`} />
                    <span className="font-mono opacity-60">{cid}:</span>
                    <span>{cname}</span>
                  </button>
                );
              })}
            </div>

            {/* Interactive Viewfinder Dark Stage */}
            <div
              ref={stageContainerRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0B0F17]"
            >
              <ViewfinderReticles
                label={
                  currentItem
                    ? `${currentItem.filename} (${currentItem.width}×${currentItem.height})`
                    : "NO MEDIA"
                }
              />

              {currentItem ? (
                <div
                  style={{ width: fittedSize.w, height: fittedSize.h }}
                  className="relative select-none shadow-2xl"
                >
                  <img
                    src={api.datasetItemImageUrl(currentItem.id)}
                    alt={currentItem.filename}
                    draggable={false}
                    className="block h-full w-full select-none"
                  />
                  <svg
                    ref={svgRef}
                    width={fittedSize.w}
                    height={fittedSize.h}
                    onPointerDown={handleSvgPointerDown}
                    onPointerMove={handleSvgPointerMove}
                    onPointerUp={handleSvgPointerUp}
                    onPointerLeave={() => setHoverNorm(null)}
                    className={`absolute inset-0 h-full w-full touch-none ${
                      toolMode === "draw" ? "cursor-crosshair" : "cursor-default"
                    }`}
                  >
                    {/* Crosshair guide in draw mode */}
                    {toolMode === "draw" && hoverNorm && !dragState && (
                      <g pointerEvents="none" opacity={0.45}>
                        <line
                          x1={hoverNorm.x * fittedSize.w}
                          y1={0}
                          x2={hoverNorm.x * fittedSize.w}
                          y2={fittedSize.h}
                          stroke="#93c5fd"
                          strokeDasharray="4 4"
                          strokeWidth={1}
                        />
                        <line
                          x1={0}
                          y1={hoverNorm.y * fittedSize.h}
                          x2={fittedSize.w}
                          y2={hoverNorm.y * fittedSize.h}
                          stroke="#93c5fd"
                          strokeDasharray="4 4"
                          strokeWidth={1}
                        />
                      </g>
                    )}

                    {/* Saved & active BBoxes */}
                    {draftBoxes.map((box, idx) => {
                      const st = getClassStyle(box.class_id);
                      const isSel = box.id === selectedBoxId;
                      const x = (box.x_center - box.width / 2) * fittedSize.w;
                      const y = (box.y_center - box.height / 2) * fittedSize.h;
                      const w = Math.max(4, box.width * fittedSize.w);
                      const h = Math.max(4, box.height * fittedSize.h);
                      const labelText = `#${idx + 1} ${
                        currentDataset.classes[box.class_id] ?? box.class_id
                      }${box.conf != null ? ` ${Math.round(box.conf * 100)}%` : ""}`;
                      const labelY = y >= 20 ? y - 18 : y + 2;

                      return (
                        <g key={box.id}>
                          <rect
                            x={x}
                            y={y}
                            width={w}
                            height={h}
                            fill={isSel ? st.fillRgba : "rgba(0,0,0,0.02)"}
                            stroke={st.hex}
                            strokeWidth={isSel ? 2.5 : 1.8}
                            className="cursor-move"
                            onPointerDown={(e) => handleBoxPointerDown(e, box)}
                          />
                          <g pointerEvents="none">
                            <rect
                              x={x}
                              y={labelY}
                              width={Math.min(fittedSize.w - x, labelText.length * 7.2 + 12)}
                              height={17}
                              rx={4}
                              fill={st.hex}
                            />
                            <text
                              x={x + 5}
                              y={labelY + 12}
                              fill="#ffffff"
                              fontSize={10.5}
                              fontWeight={700}
                              fontFamily="ui-monospace, monospace"
                            >
                              {labelText}
                            </text>
                          </g>

                          {/* Corner resize handles when selected */}
                          {isSel &&
                            (
                              [
                                ["nw", x, y],
                                ["ne", x + w, y],
                                ["sw", x, y + h],
                                ["se", x + w, y + h],
                              ] as [ResizeHandle, number, number][]
                            ).map(([handle, hx, hy]) => (
                              <rect
                                key={handle}
                                x={hx - 4}
                                y={hy - 4}
                                width={8}
                                height={8}
                                rx={1.5}
                                fill="#ffffff"
                                stroke={st.hex}
                                strokeWidth={2}
                                className={
                                  handle === "nw" || handle === "se"
                                    ? "cursor-nwse-resize"
                                    : "cursor-nesw-resize"
                                }
                                onPointerDown={(e) => handleHandlePointerDown(e, box, handle)}
                              />
                            ))}
                        </g>
                      );
                    })}

                    {/* Rubber-band preview while drawing */}
                    {dragState?.mode === "draw" && (
                      <rect
                        x={Math.min(dragState.startX, dragState.curX) * fittedSize.w}
                        y={Math.min(dragState.startY, dragState.curY) * fittedSize.h}
                        width={Math.abs(dragState.curX - dragState.startX) * fittedSize.w}
                        height={Math.abs(dragState.curY - dragState.startY) * fittedSize.h}
                        fill={getClassStyle(activeClassId).fillRgba}
                        stroke={getClassStyle(activeClassId).hex}
                        strokeWidth={2}
                        strokeDasharray="5 3"
                        pointerEvents="none"
                      />
                    )}
                  </svg>
                </div>
              ) : (
                <div className="text-center text-xs text-slate-400">
                  請從左側上傳圖片或從既有執行批次擷取影片影格
                </div>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
              <span>提示：左鍵拖拉畫框 · 點擊框可拖移或拖曳四角縮放 · 右側可更改所屬類別</span>
              <span className="font-mono">←/→ 換張 · 1~9 切類 · Delete 刪框 · C 沿用前張</span>
            </div>
          </div>

          {/* Right Column (3 cols): Class Manager & Box Inspector */}
          <div className="flex min-h-0 flex-col gap-3 lg:col-span-3">
            {/* Class Manager */}
            <div className="studio-panel flex flex-col p-3">
              <div className="mb-2 flex items-center justify-between border-b border-zinc-100 pb-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                  <Tag className="h-3.5 w-3.5 text-blue-600" />
                  <span>類別詞典 ({currentDataset.classes.length})</span>
                </span>
                <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-zinc-500">
                  <input
                    type="checkbox"
                    checked={prelabelAddClasses}
                    onChange={(e) => setPrelabelAddClasses(e.target.checked)}
                    className="rounded"
                  />
                  <span>預標納入新類</span>
                </label>
              </div>

              <div className="flex gap-1.5 mb-2">
                <input
                  type="text"
                  value={newClassInput}
                  onChange={(e) => setNewClassInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddClass();
                    }
                  }}
                  placeholder="輸入新類別名（如 waste）..."
                  className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs outline-none focus:border-blue-400 focus:bg-white"
                />
                <button
                  type="button"
                  onClick={handleAddClass}
                  className="rounded-xl bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                >
                  新增
                </button>
              </div>

              <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5 text-xs">
                {currentDataset.classes.map((cname, idx) => {
                  const st = getClassStyle(idx);
                  const active = activeClassId === idx;
                  return (
                    <div
                      key={`${idx}-${cname}`}
                      onClick={() => setActiveClassId(idx)}
                      className={`flex cursor-pointer items-center justify-between gap-1.5 rounded-xl border px-2 py-1 transition ${
                        active
                          ? "border-slate-900 bg-slate-900/5 font-bold"
                          : "border-zinc-200/80 bg-zinc-50/50 hover:bg-white"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${st.dotClass}`} />
                        <span className="font-mono text-[10px] text-zinc-400">{idx}</span>
                        {renamingIdx === idx ? (
                          <input
                            autoFocus
                            value={renamingText}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenamingText(e.target.value)}
                            onBlur={() => handleCommitRenameClass(idx)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") handleCommitRenameClass(idx);
                              if (e.key === "Escape") setRenamingIdx(null);
                            }}
                            className="w-full rounded border border-blue-400 bg-white px-1 py-0.5 text-[11px] outline-none"
                          />
                        ) : (
                          <span
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              setRenamingIdx(idx);
                              setRenamingText(cname);
                            }}
                            title="雙擊重新命名"
                            className="truncate text-[11px] text-zinc-800"
                          >
                            {cname}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveClass(idx);
                        }}
                        title="刪除此類別"
                        className="rounded p-0.5 text-zinc-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Object Boxes List for Current Image */}
            <div className="studio-panel flex min-h-0 flex-1 flex-col overflow-hidden p-3">
              <div className="mb-2 flex items-center justify-between border-b border-zinc-100 pb-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                  <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                  <span>本張標註框 ({draftBoxes.length})</span>
                </span>
                <span className="font-mono text-[10px] text-zinc-400">YOLO cx cy w h</span>
              </div>

              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5 text-[11px]">
                {draftBoxes.length === 0 && (
                  <p className="py-8 text-center text-xs text-zinc-400">
                    在中央畫布拖曳滑鼠，或點上方「預標目前這張」產生偵測框。
                  </p>
                )}
                {draftBoxes.map((box, idx) => {
                  const st = getClassStyle(box.class_id);
                  const isSel = box.id === selectedBoxId;
                  return (
                    <div
                      key={box.id}
                      onClick={() => setSelectedBoxId(box.id)}
                      className={`cursor-pointer rounded-xl border p-2 transition ${
                        isSel
                          ? "border-blue-500 bg-blue-50/70 ring-1 ring-blue-300"
                          : "border-zinc-200/80 bg-zinc-50/50 hover:bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${st.dotClass}`} />
                          <span className="font-mono font-bold text-zinc-600">#{idx + 1}</span>
                          <select
                            value={box.class_id}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              if (!currentItem) return;
                              const cid = Number(e.target.value);
                              const next = draftBoxes.map((b) =>
                                b.id === box.id ? { ...b, class_id: cid, source: "manual" as const } : b
                              );
                              setDraftBoxes(next);
                              persistItemChanges(currentItem.id, next);
                            }}
                            className="min-w-0 flex-1 rounded border border-zinc-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-zinc-800"
                          >
                            {currentDataset.classes.map((cname, cid) => (
                              <option key={cid} value={cid}>
                                {cid}: {cname}
                              </option>
                            ))}
                          </select>
                        </div>
                        {box.source === "ai" && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[9px] font-bold text-indigo-700">
                            AI {box.conf != null ? `${Math.round(box.conf * 100)}%` : ""}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteBox(box.id);
                          }}
                          className="rounded p-0.5 text-zinc-400 hover:text-rose-600"
                          title="刪除此框"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="mt-1 pl-3.5 font-mono text-[10px] text-zinc-500">
                        ({box.x_center.toFixed(3)}, {box.y_center.toFixed(3)}) ·{" "}
                        {box.width.toFixed(3)} × {box.height.toFixed(3)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create Dataset Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateDataset} className="studio-panel w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
              <h3 className="text-sm font-extrabold text-slate-900">新建 YOLO 標註資料集</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-4 text-xs">
              <div>
                <label className="mb-1 block font-bold text-slate-700">資料集名稱</label>
                <input
                  autoFocus
                  required
                  value={newDsName}
                  onChange={(e) => setNewDsName(e.target.value)}
                  placeholder="例如：新北路口垃圾包自訂訓練集"
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="mb-1 block font-bold text-slate-700">預設類別（逗號分隔）</label>
                <input
                  value={newDsClasses}
                  onChange={(e) => setNewDsClasses(e.target.value)}
                  placeholder="person, waste, bag, bottle"
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 font-mono outline-none focus:border-blue-500"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {CLASS_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setNewDsClasses(p.classes.join(", "))}
                      className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 hover:bg-blue-50 hover:text-blue-700"
                    >
                      套用：{p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block font-bold text-slate-700">備註說明（選填）</label>
                <input
                  value={newDsDesc}
                  onChange={(e) => setNewDsDesc(e.target.value)}
                  placeholder="例：用於微調 YOLO11n 辨識 bag / waste 類別"
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 outline-none focus:border-blue-500"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-100 bg-zinc-50/70 px-4 py-3">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-full border border-zinc-200 bg-white px-4 py-1.5 text-xs font-semibold text-zinc-700"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800"
              >
                建立資料集
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Extract Video Frames Modal */}
      {frameModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <div className="studio-panel w-full max-w-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-extrabold text-slate-900">從執行批次影片擷取影格</h3>
              </div>
              <button
                type="button"
                onClick={() => setFrameModalOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <div>
                <label className="mb-1 block font-bold text-slate-700">1. 選擇已完成的執行批次</label>
                <select
                  value={sourceRunId}
                  onChange={async (e) => {
                    const rid = e.target.value;
                    setSourceRunId(rid);
                    if (rid) {
                      const vr = await api.listRunVideos(rid, false);
                      setSourceVideos(vr.videos);
                      setSourceVideoId(vr.videos[0]?.id || "");
                    }
                  }}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2"
                >
                  {runs.length === 0 && <option value="">尚無已完成的執行批次</option>}
                  {runs.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.started_at.slice(0, 19).replace("T", " ")} ·{" "}
                      {(r.config_snapshot?.name as string) || r.id.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-bold text-slate-700">2. 選擇來源影片</label>
                <select
                  value={sourceVideoId}
                  onChange={(e) => setSourceVideoId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2"
                >
                  {sourceVideos.length === 0 && <option value="">此批次尚無影片</option>}
                  {sourceVideos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.filename} ({v.total_frames} 幀 · {v.alert_count} 異常)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-bold text-slate-700">取樣間隔（秒）</label>
                  <input
                    type="number"
                    min={0.1}
                    max={30}
                    step={0.1}
                    value={frameIntervalSec}
                    onChange={(e) => setFrameIntervalSec(Number(e.target.value) || 1.0)}
                    className="w-full rounded-xl border border-zinc-200 px-3 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold text-slate-700">最多擷取張數</label>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={frameMaxCount}
                    onChange={(e) => setFrameMaxCount(Number(e.target.value) || 15)}
                    className="w-full rounded-xl border border-zinc-200 px-3 py-1.5 font-mono"
                  />
                </div>
              </div>

              <div className="space-y-1.5 rounded-xl border border-zinc-200/80 bg-zinc-50 p-2.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={frameOnlyAlerts}
                    onChange={(e) => setFrameOnlyAlerts(e.target.checked)}
                  />
                  <span className="font-semibold text-zinc-800">僅擷取觸發異常區間影格</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={frameAutoPrelabel}
                    onChange={(e) => setFrameAutoPrelabel(e.target.checked)}
                  />
                  <span className="font-semibold text-indigo-700">
                    擷取後立即用 {prelabelModel} 自動 AI 預標註
                  </span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-100 bg-zinc-50/70 px-4 py-3">
              <button
                type="button"
                onClick={() => setFrameModalOpen(false)}
                className="rounded-full border border-zinc-200 bg-white px-4 py-1.5 text-xs font-semibold text-zinc-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busyImportFrames || !sourceVideoId}
                onClick={handleImportFrames}
                className="rounded-full bg-indigo-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                {busyImportFrames ? "擷取處理中..." : "開始擷取影格"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
