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
  Maximize2,
  Minimize2,
  MousePointer,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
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
}

const CLASS_PALETTE: ClassStyle[] = [
  { hex: "#2563eb", fillRgba: "rgba(37, 99, 235, 0.16)", dotClass: "bg-blue-600" },
  { hex: "#e11d48", fillRgba: "rgba(225, 29, 72, 0.16)", dotClass: "bg-rose-600" },
  { hex: "#059669", fillRgba: "rgba(5, 150, 105, 0.16)", dotClass: "bg-emerald-600" },
  { hex: "#d97706", fillRgba: "rgba(217, 119, 6, 0.16)", dotClass: "bg-amber-600" },
  { hex: "#7c3aed", fillRgba: "rgba(124, 58, 237, 0.16)", dotClass: "bg-violet-600" },
  { hex: "#0891b2", fillRgba: "rgba(8, 145, 178, 0.16)", dotClass: "bg-cyan-600" },
  { hex: "#c026d3", fillRgba: "rgba(192, 38, 211, 0.16)", dotClass: "bg-fuchsia-600" },
  { hex: "#ea580c", fillRgba: "rgba(234, 88, 12, 0.16)", dotClass: "bg-orange-600" },
];

function getClassStyle(classId: number): ClassStyle {
  return CLASS_PALETTE[Math.abs(classId) % CLASS_PALETTE.length];
}

type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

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

const SPLIT_PRESETS = [
  { label: "70 / 20 / 10 (標準三切)", train: 70, val: 20, test: 10 },
  { label: "80 / 20 / 0 (僅訓練/驗證)", train: 80, val: 20, test: 0 },
  { label: "60 / 20 / 20 (均衡測試)", train: 60, val: 20, test: 20 },
];

const SPLIT_BADGE_CLASS: Record<"train" | "val" | "test", string> = {
  train: "bg-slate-200/80 text-slate-700",
  val: "bg-amber-100 text-amber-800",
  test: "bg-emerald-100 text-emerald-800",
};

function computeSplitPreview(n: number, tr: number, va: number, te: number) {
  if (n <= 0) return { train: 0, val: 0, test: 0 };
  const weights = [Math.max(0, tr), Math.max(0, va), Math.max(0, te)];
  const total = weights[0] + weights[1] + weights[2];
  if (total <= 0) return { train: n, val: 0, test: 0 };
  const quotas = weights.map((w) => n * (w / total));
  const counts = quotas.map((q) => Math.floor(q));
  const rem = n - (counts[0] + counts[1] + counts[2]);
  if (rem > 0) {
    const order = [0, 1, 2].sort((a, b) => {
      const diffA = quotas[a] - counts[a];
      const diffB = quotas[b] - counts[b];
      if (diffB !== diffA) return diffB - diffA;
      const needA = counts[a] === 0 && weights[a] > 0 ? 1 : 0;
      const needB = counts[b] === 0 && weights[b] > 0 ? 1 : 0;
      if (needB !== needA) return needB - needA;
      return a - b;
    });
    for (let i = 0; i < rem; i++) counts[order[i]] += 1;
  }
  return { train: counts[0], val: counts[1], test: counts[2] };
}

export const DatasetStudio: React.FC = () => {
  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [items, setItems] = useState<DatasetItemRecord[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);

  const [itemFilter, setItemFilter] = useState<
    "all" | "unlabeled" | "labeled" | "train" | "val" | "test"
  >("all");
  const [toolMode, setToolMode] = useState<"draw" | "select">("draw");
  const [activeClassId, setActiveClassId] = useState<number>(0);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [draftBoxes, setDraftBoxes] = useState<DatasetBox[]>([]);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [hoverNorm, setHoverNorm] = useState<{ x: number; y: number } | null>(null);

  // Canvas expand & zoom controls
  const [canvasExpanded, setCanvasExpanded] = useState<boolean>(false);
  const [zoomScale, setZoomScale] = useState<number>(1);

  const [savingStatus, setSavingStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [statusBanner, setStatusBanner] = useState<string>("");
  const [errorBanner, setErrorBanner] = useState<string>("");

  // Class editing
  const [newClassInput, setNewClassInput] = useState<string>("");
  const [renamingIdx, setRenamingIdx] = useState<number | null>(null);
  const [renamingText, setRenamingText] = useState<string>("");

  // Create dataset modal
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [newDsName, setNewDsName] = useState<string>("");
  const [newDsDesc, setNewDsDesc] = useState<string>("");
  const [newDsClasses, setNewDsClasses] = useState<string>("person, waste, bag, bottle");

  // Custom Train / Val / Test split modal
  const [splitModalOpen, setSplitModalOpen] = useState<boolean>(false);
  const [splitTrainRatio, setSplitTrainRatio] = useState<number>(70);
  const [splitValRatio, setSplitValRatio] = useState<number>(20);
  const [splitTestRatio, setSplitTestRatio] = useState<number>(10);

  // Video frame extractor modal
  const [frameModalOpen, setFrameModalOpen] = useState<boolean>(false);
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [sourceRunId, setSourceRunId] = useState<string>("");
  const [sourceVideos, setSourceVideos] = useState<VideoRecord[]>([]);
  const [sourceVideoId, setSourceVideoId] = useState<string>("");
  const [frameIntervalSec, setFrameIntervalSec] = useState<number>(1.0);
  const [frameMaxCount, setFrameMaxCount] = useState<number>(15);
  const [frameOnlyAlerts, setFrameOnlyAlerts] = useState<boolean>(false);
  const [busyImportFrames, setBusyImportFrames] = useState<boolean>(false);

  // Canvas refs & ResizeObserver dimensions
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStateRef = useRef<DragState | null>(null);
  const draftBoxesRef = useRef<DatasetBox[]>([]);
  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 640, h: 480 });

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  useEffect(() => {
    draftBoxesRef.current = draftBoxes;
  }, [draftBoxes]);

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
      if (itemFilter === "test") return it.split === "test";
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

  // Reset selection & zoom ONLY when switching to a different image (NOT after saving edits on the same image!)
  useEffect(() => {
    setDragState(null);
    setSelectedBoxId(null);
    setZoomScale(1);
    setDraftBoxes(currentItem ? currentItem.annotations : []);
  }, [currentItem?.id]);

  // Keep draftBoxes synced with server copy only while idle (never overwrite active drag or clear selectedBoxId)
  useEffect(() => {
    if (!dragStateRef.current && currentItem) {
      setDraftBoxes(currentItem.annotations);
    }
  }, [currentItem?.annotations]);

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
  }, [currentItem?.id, canvasExpanded]);

  const fittedSize = useMemo(() => {
    const iw = currentItem?.width || 640;
    const ih = currentItem?.height || 480;
    const pad = canvasExpanded ? 8 : 12;
    const maxW = Math.max(120, stageBounds.w - pad);
    const maxH = Math.max(120, stageBounds.h - pad);
    const scale = Math.min(maxW / iw, maxH / ih);
    return {
      w: Math.max(100, Math.floor(iw * scale)),
      h: Math.max(80, Math.floor(ih * scale)),
    };
  }, [currentItem?.width, currentItem?.height, stageBounds, canvasExpanded]);

  const displaySize = useMemo(
    () => ({
      w: Math.max(100, Math.round(fittedSize.w * zoomScale)),
      h: Math.max(80, Math.round(fittedSize.h * zoomScale)),
    }),
    [fittedSize, zoomScale]
  );

  const persistItemChanges = useCallback(
    async (itemId: string, nextBoxes: DatasetBox[], nextSplit?: "train" | "val" | "test") => {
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
      const next = draftBoxesRef.current.filter((b) => b.id !== boxId);
      draftBoxesRef.current = next;
      setDraftBoxes(next);
      if (selectedBoxId === boxId) setSelectedBoxId(null);
      persistItemChanges(currentItem.id, next);
    },
    [currentItem, selectedBoxId, persistItemChanges]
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
    }));
    draftBoxesRef.current = cloned;
    setDraftBoxes(cloned);
    setSelectedBoxId(cloned[0]?.id || null);
    setStatusBanner(`已從「${prevItem.filename}」複製 ${cloned.length} 個標註框`);
    persistItemChanges(currentItem.id, cloned);
  }, [currentItem, filteredItems, currentFilteredIdx, persistItemChanges]);

  // Keyboard shortcuts for high-speed labeling
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (createOpen || frameModalOpen || splitModalOpen) return;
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
        if (dragStateRef.current || selectedBoxId) {
          setDragState(null);
          setSelectedBoxId(null);
        } else if (canvasExpanded) {
          setCanvasExpanded(false);
        }
      } else if (e.key.toLowerCase() === "c") {
        e.preventDefault();
        handleCopyPreviousBoxes();
      } else if (e.key.toLowerCase() === "w") {
        setToolMode("draw");
      } else if (e.key.toLowerCase() === "v") {
        setToolMode("select");
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setCanvasExpanded((prev) => !prev);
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
    splitModalOpen,
    canvasExpanded,
    navigateItem,
    selectedBoxId,
    handleDeleteBox,
    handleCopyPreviousBoxes,
    currentDataset,
  ]);

  const toNormCoords = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0.5, y: 0.5 };
    const rect = svg.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  }, []);

  // Reliable window-level pointer tracking during active draw/move/resize
  useEffect(() => {
    if (!dragState) return;

    const onWindowMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (!ds) return;
      const { x, y } = toNormCoords(e.clientX, e.clientY);
      setHoverNorm({ x, y });

      if (ds.mode === "draw") {
        const nextDs: DragState = { ...ds, curX: x, curY: y };
        dragStateRef.current = nextDs;
        setDragState(nextDs);
        return;
      }

      if (ds.mode === "move") {
        const dx = x - ds.startX;
        const dy = y - ds.startY;
        const halfW = ds.initBox.width / 2;
        const halfH = ds.initBox.height / 2;
        const nextXc = Math.max(halfW, Math.min(1 - halfW, ds.initBox.x_center + dx));
        const nextYc = Math.max(halfH, Math.min(1 - halfH, ds.initBox.y_center + dy));
        const nextBoxes = draftBoxesRef.current.map((b) =>
          b.id === ds.boxId ? { ...b, x_center: nextXc, y_center: nextYc } : b
        );
        draftBoxesRef.current = nextBoxes;
        setDraftBoxes(nextBoxes);
        return;
      }

      if (ds.mode === "resize") {
        const minSz = 0.01;
        let x1 = ds.initX1;
        let y1 = ds.initY1;
        let x2 = ds.initX2;
        let y2 = ds.initY2;
        if (ds.handle.includes("w")) x1 = Math.min(x2 - minSz, x);
        if (ds.handle.includes("e")) x2 = Math.max(x1 + minSz, x);
        if (ds.handle.includes("n")) y1 = Math.min(y2 - minSz, y);
        if (ds.handle.includes("s")) y2 = Math.max(y1 + minSz, y);
        x1 = Math.max(0, x1);
        y1 = Math.max(0, y1);
        x2 = Math.min(1, x2);
        y2 = Math.min(1, y2);
        const nextXc = (x1 + x2) / 2;
        const nextYc = (y1 + y2) / 2;
        const nextW = x2 - x1;
        const nextH = y2 - y1;
        const nextBoxes = draftBoxesRef.current.map((b) =>
          b.id === ds.boxId
            ? { ...b, x_center: nextXc, y_center: nextYc, width: nextW, height: nextH }
            : b
        );
        draftBoxesRef.current = nextBoxes;
        setDraftBoxes(nextBoxes);
      }
    };

    const onWindowUp = () => {
      const ds = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);
      if (!ds || !currentItem) return;

      if (ds.mode === "draw") {
        const x1 = Math.min(ds.startX, ds.curX);
        const x2 = Math.max(ds.startX, ds.curX);
        const y1 = Math.min(ds.startY, ds.curY);
        const y2 = Math.max(ds.startY, ds.curY);
        const w = x2 - x1;
        const h = y2 - y1;
        if (w >= 0.008 && h >= 0.008) {
          const newBox: DatasetBox = {
            id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
            class_id: activeClassId,
            x_center: Number(((x1 + x2) / 2).toFixed(6)),
            y_center: Number(((y1 + y2) / 2).toFixed(6)),
            width: Number(w.toFixed(6)),
            height: Number(h.toFixed(6)),
            source: "manual",
          };
          const next = [...draftBoxesRef.current, newBox];
          draftBoxesRef.current = next;
          setDraftBoxes(next);
          setSelectedBoxId(newBox.id);
          persistItemChanges(currentItem.id, next);
        }
        return;
      }

      persistItemChanges(currentItem.id, draftBoxesRef.current);
    };

    window.addEventListener("pointermove", onWindowMove);
    window.addEventListener("pointerup", onWindowUp);
    window.addEventListener("pointercancel", onWindowUp);
    return () => {
      window.removeEventListener("pointermove", onWindowMove);
      window.removeEventListener("pointerup", onWindowUp);
      window.removeEventListener("pointercancel", onWindowUp);
    };
  }, [Boolean(dragState), toNormCoords, currentItem, activeClassId, persistItemChanges]);

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!currentItem || e.button !== 0) return;
    e.preventDefault();
    const { x, y } = toNormCoords(e.clientX, e.clientY);
    if (toolMode === "select") {
      setSelectedBoxId(null);
      return;
    }
    setSelectedBoxId(null);
    const nextDs: DragState = { mode: "draw", startX: x, startY: y, curX: x, curY: y };
    dragStateRef.current = nextDs;
    setDragState(nextDs);
  };

  const handleBoxPointerDown = (e: React.PointerEvent<SVGRectElement>, box: DatasetBox) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    const { x, y } = toNormCoords(e.clientX, e.clientY);
    setSelectedBoxId(box.id);
    const nextDs: DragState = {
      mode: "move",
      boxId: box.id,
      startX: x,
      startY: y,
      initBox: { ...box },
    };
    dragStateRef.current = nextDs;
    setDragState(nextDs);
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent<SVGRectElement>,
    box: DatasetBox,
    handle: ResizeHandle
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;
    setSelectedBoxId(box.id);
    const nextDs: DragState = {
      mode: "resize",
      boxId: box.id,
      handle,
      initX1: box.x_center - box.width / 2,
      initY1: box.y_center - box.height / 2,
      initX2: box.x_center + box.width / 2,
      initY2: box.y_center + box.height / 2,
    };
    dragStateRef.current = nextDs;
    setDragState(nextDs);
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

  const handleAddClass = async () => {
    if (!currentDataset) return;
    const trimmed = newClassInput.trim();
    if (!trimmed) return;
    if (currentDataset.classes.includes(trimmed)) {
      setActiveClassId(currentDataset.classes.indexOf(trimmed));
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
      setStatusBanner("已移除類別並同步重映射其餘標註框");
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyCustomSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentDataset) return;
    const sum = splitTrainRatio + splitValRatio + splitTestRatio;
    if (sum <= 0) {
      setErrorBanner("Train / Val / Test 比例總和必須大於 0");
      return;
    }
    setErrorBanner("");
    try {
      const res = await api.autoSplitDataset(currentDataset.id, {
        train_ratio: splitTrainRatio,
        val_ratio: splitValRatio,
        test_ratio: splitTestRatio,
      });
      setSplitModalOpen(false);
      await loadDatasetItems(currentDataset.id);
      setStatusBanner(
        `已完成自訂比例分配：Train ${res.train_count} 張 / Val ${res.val_count} 張 / Test ${res.test_count} 張`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
    }
  };

  const splitPreview = useMemo(
    () => computeSplitPreview(items.length, splitTrainRatio, splitValRatio, splitTestRatio),
    [items.length, splitTrainRatio, splitValRatio, splitTestRatio]
  );

  const selectedBox = useMemo(
    () => draftBoxes.find((b) => b.id === selectedBoxId) || null,
    [draftBoxes, selectedBoxId]
  );

  return (
    <div className="flex h-full flex-col gap-2.5 overflow-hidden px-3.5 py-3" translate="no">
      {/* Top Studio Action Bar */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-50 text-amber-600 ring-1 ring-amber-200/80">
              <Database className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-extrabold text-slate-900">資料集標註</span>
          </div>

          <select
            value={selectedDatasetId || ""}
            onChange={(e) => setSelectedDatasetId(e.target.value || null)}
            className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-semibold text-zinc-800"
          >
            {datasets.length === 0 && <option value="">尚無資料集（請先建立）</option>}
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name} ({ds.item_count} 張 / {ds.box_count} 框)
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-slate-800"
          >
            <Plus className="h-3 w-3" />
            <span>新增</span>
          </button>

          {currentDataset && (
            <button
              type="button"
              onClick={handleDeleteDataset}
              title="刪除此資料集與磁碟圖片"
              className="rounded-full border border-zinc-200 bg-white p-1 text-zinc-400 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Telemetry + Custom Split + Export */}
        {currentDataset && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-zinc-600">
              已標 {currentDataset.labeled_count}/{currentDataset.item_count} · {currentDataset.box_count} 框 · T{currentDataset.train_count}/V{currentDataset.val_count}/Te{currentDataset.test_count}
            </span>

            <button
              type="button"
              onClick={() => setSplitModalOpen(true)}
              disabled={items.length === 0}
              title="自訂 Train / Val / Test 資料集比例並重新分配"
              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50/90 px-2.5 py-1 text-[11px] font-bold text-amber-800 transition hover:bg-amber-100 disabled:opacity-40"
            >
              <Scissors className="h-3 w-3 text-amber-600" />
              <span>切分比例</span>
            </button>

            <a
              href={api.exportDatasetYoloUrl(currentDataset.id)}
              download
              className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-bold text-white shadow-sm transition hover:bg-emerald-700"
              title="匯出標準 YOLO 訓練格式 ZIP（images/ + labels/ + data.yaml + classes.txt）"
            >
              <Download className="h-3 w-3" />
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

      {/* Main Studio Body */}
      {!currentDataset ? (
        <div className="studio-panel flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
            <Database className="h-7 w-7" />
          </div>
          <h2 className="mt-4 text-base font-extrabold text-slate-900">
            建立您的第一個 YOLO 訓練資料集
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
            可上傳現場照片或直接從既有監視器執行批次擷取影格，自由框選與拉動四角/四邊調整 BBox、自訂 Train / Val / Test 比例，並匯出標準{" "}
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
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[224px_minmax(0,1fr)_248px]">
          {/* Left Column (224px, hidden in fullscreen mode): Import + Image Queue */}
          {!canvasExpanded && (
            <div className="studio-panel flex min-h-0 flex-col overflow-hidden p-2.5">
              <div className="flex gap-1.5 border-b border-zinc-100 pb-2">
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-xl bg-blue-600 px-2 py-1.5 text-[11px] font-bold text-white transition hover:bg-blue-700">
                  <Upload className="h-3.5 w-3.5" />
                  <span>上傳圖片</span>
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
                  className="flex flex-1 items-center justify-center gap-1 rounded-xl border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-bold text-zinc-800 transition hover:bg-zinc-50"
                >
                  <Film className="h-3.5 w-3.5 text-indigo-600" />
                  <span>擷取影格</span>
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
                    ["test", "Test"],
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
                            className={`rounded px-1.5 py-0.2 font-mono font-bold uppercase ${SPLIT_BADGE_CLASS[it.split]}`}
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
          )}

          {/* Center Canvas Workspace (Normal inline pane OR Fullscreen fixed 100vw×100vh lightbox) */}
          <div
            className={
              canvasExpanded
                ? "fixed inset-0 z-50 flex flex-col bg-[#070A10] p-2.5 sm:p-3 text-slate-100"
                : "studio-panel flex min-h-0 min-w-0 flex-col overflow-hidden p-2.5"
            }
          >
            {canvasExpanded ? (
              /* Fullscreen Dark Optical HUD Header (single streamlined row) */
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900/95 px-3 py-1.5 shadow-lg">
                <div className="flex min-w-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCanvasExpanded(false)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-3 py-1 text-[11px] font-bold text-white shadow-sm transition hover:bg-blue-500"
                    title="退出全螢幕標註 [F / Esc]"
                  >
                    <Minimize2 className="h-3 w-3" />
                    <span>退出全螢幕 [F]</span>
                  </button>
                  {currentItem && (
                    <span className="hidden truncate font-mono text-[11px] text-slate-300 md:inline">
                      {currentItem.filename} ({currentItem.width}×{currentItem.height})
                    </span>
                  )}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => navigateItem(-1)}
                      disabled={filteredItems.length <= 1}
                      className="rounded-full border border-white/15 bg-white/5 p-1 text-slate-200 hover:bg-white/15 disabled:opacity-40"
                      title="上一張 [←]"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[10.5px] text-slate-300">
                      {currentFilteredIdx >= 0
                        ? `${currentFilteredIdx + 1}/${filteredItems.length}`
                        : "0/0"}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigateItem(1)}
                      disabled={filteredItems.length <= 1}
                      className="rounded-full border border-white/15 bg-white/5 p-1 text-slate-200 hover:bg-white/15 disabled:opacity-40"
                      title="下一張 [→]"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Center Class Brush Pills */}
                <div className="flex flex-wrap items-center gap-1">
                  {currentDataset.classes.map((cname, cid) => {
                    const st = getClassStyle(cid);
                    const active = activeClassId === cid;
                    return (
                      <button
                        key={`${cid}-${cname}`}
                        type="button"
                        onClick={() => setActiveClassId(cid)}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold transition ${
                          active
                            ? "border-blue-400 bg-white text-slate-900 shadow-sm"
                            : "border-white/15 bg-white/5 text-slate-200 hover:bg-white/15"
                        }`}
                        title={`快捷鍵 [${cid + 1}]`}
                      >
                        <span className={`h-2 w-2 rounded-full ${st.dotClass}`} />
                        <span className="font-mono opacity-65">{cid}:</span>
                        <span>{cname}</span>
                      </button>
                    );
                  })}
                  {selectedBox && currentItem && (
                    <select
                      value={selectedBox.class_id}
                      onChange={(e) => {
                        const cid = Number(e.target.value);
                        const next = draftBoxesRef.current.map((b) =>
                          b.id === selectedBox.id
                            ? { ...b, class_id: cid, source: "manual" as const }
                            : b
                        );
                        draftBoxesRef.current = next;
                        setDraftBoxes(next);
                        persistItemChanges(currentItem.id, next);
                      }}
                      title="修改目前選取框的類別"
                      className="ml-1 rounded-full border border-blue-400/50 bg-slate-800 px-2 py-0.5 text-[10.5px] font-semibold text-blue-200 outline-none"
                    >
                      {currentDataset.classes.map((cname, cid) => (
                        <option key={cid} value={cid}>
                          改類→ {cid}: {cname}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Right Controls */}
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center rounded-full border border-white/15 bg-white/5 p-0.5 text-[10.5px] font-bold">
                    <button
                      type="button"
                      onClick={() => setToolMode("draw")}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                        toolMode === "draw" ? "bg-white text-slate-900" : "text-slate-300"
                      }`}
                    >
                      <Square className="h-3 w-3" />
                      <span>畫框</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setToolMode("select")}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                        toolMode === "select" ? "bg-white text-slate-900" : "text-slate-300"
                      }`}
                    >
                      <MousePointer className="h-3 w-3" />
                      <span>調整</span>
                    </button>
                  </div>

                  <div className="flex items-center rounded-full border border-white/15 bg-white/5 p-0.5 text-[10px] font-bold text-slate-200">
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                      disabled={!currentItem || zoomScale <= 0.5}
                      className="rounded-full p-1 hover:bg-white/10 disabled:opacity-40"
                    >
                      <ZoomOut className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomScale(1)}
                      className="px-1.5 font-mono text-[10px]"
                    >
                      {Math.round(zoomScale * 100)}%
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.min(3.5, Number((z + 0.25).toFixed(2))))}
                      disabled={!currentItem || zoomScale >= 3.5}
                      className="rounded-full p-1 hover:bg-white/10 disabled:opacity-40"
                    >
                      <ZoomIn className="h-3 w-3" />
                    </button>
                  </div>

                  {currentItem && (
                    <div className="hidden items-center rounded-full border border-white/15 bg-white/5 p-0.5 text-[10px] font-bold sm:flex">
                      {(["train", "val", "test"] as const).map((sp) => (
                        <button
                          key={sp}
                          type="button"
                          onClick={() => persistItemChanges(currentItem.id, draftBoxes, sp)}
                          className={`rounded-full px-2 py-0.5 uppercase transition ${
                            currentItem.split === sp
                              ? sp === "val"
                                ? "bg-amber-500 text-white"
                                : sp === "test"
                                ? "bg-emerald-600 text-white"
                                : "bg-white text-slate-900"
                              : "text-slate-400 hover:text-white"
                          }`}
                        >
                          {sp}
                        </button>
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleCopyPreviousBoxes}
                    disabled={!currentItem || filteredItems.length <= 1}
                    title="複製上一張圖片的標註框 [C]"
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2 py-1 text-[10.5px] font-semibold text-slate-200 hover:bg-white/15 disabled:opacity-40"
                  >
                    <Copy className="h-3 w-3" />
                    <span>沿用</span>
                  </button>
                  {selectedBox && (
                    <button
                      type="button"
                      onClick={() => handleDeleteBox(selectedBox.id)}
                      title="刪除目前選取框 [Delete]"
                      className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-1 text-[10.5px] font-semibold text-rose-300 ring-1 ring-rose-400/40 hover:bg-rose-500/35"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>刪框</span>
                    </button>
                  )}
                  {savingStatus !== "idle" && (
                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-400">
                      <Check className="h-3 w-3" />
                      {savingStatus === "saving" ? "存..." : "已存"}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              /* Normal Inline Mode: 2 Structured Slim Rows (no orphan wrap) */
              <div className="mb-2 space-y-1.5 border-b border-zinc-100 pb-2">
                {/* Row 1: Mode + Zoom + Batch Box Ops + Fullscreen CTA */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5 text-[10.5px] font-bold">
                      <button
                        type="button"
                        onClick={() => setToolMode("draw")}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition ${
                          toolMode === "draw"
                            ? "bg-slate-900 text-white shadow-sm"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                        title="畫框模式 [W]"
                      >
                        <Square className="h-3 w-3" />
                        <span>畫框</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setToolMode("select")}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 transition ${
                          toolMode === "select"
                            ? "bg-slate-900 text-white shadow-sm"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                        title="選取與調整模式 [V]"
                      >
                        <MousePointer className="h-3 w-3" />
                        <span>調整</span>
                      </button>
                    </div>

                    <div className="flex items-center rounded-full border border-zinc-200 bg-white p-0.5 text-[10px] font-bold text-zinc-700">
                      <button
                        type="button"
                        onClick={() => setZoomScale((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                        disabled={!currentItem || zoomScale <= 0.5}
                        className="rounded-full p-1 hover:bg-zinc-100 disabled:opacity-40"
                        title="縮小畫面"
                      >
                        <ZoomOut className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setZoomScale(1)}
                        disabled={!currentItem}
                        className="px-1.5 font-mono text-[10px] hover:text-blue-600"
                        title="重設為適應視窗大小 (100%)"
                      >
                        {Math.round(zoomScale * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => setZoomScale((z) => Math.min(3.5, Number((z + 0.25).toFixed(2))))}
                        disabled={!currentItem || zoomScale >= 3.5}
                        className="rounded-full p-1 hover:bg-zinc-100 disabled:opacity-40"
                        title="放大細節"
                      >
                        <ZoomIn className="h-3 w-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleCopyPreviousBoxes}
                      disabled={!currentItem || filteredItems.length <= 1}
                      title="複製上一張圖片的標註框 [C]"
                      className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    >
                      <Copy className="h-3 w-3" />
                      <span>沿用前張</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!currentItem || draftBoxes.length === 0) return;
                        draftBoxesRef.current = [];
                        setDraftBoxes([]);
                        setSelectedBoxId(null);
                        persistItemChanges(currentItem.id, []);
                      }}
                      disabled={!currentItem || draftBoxes.length === 0}
                      className="rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[10.5px] font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    >
                      清空
                    </button>
                    {selectedBox && (
                      <button
                        type="button"
                        onClick={() => handleDeleteBox(selectedBox.id)}
                        title="刪除目前選取框 [Delete]"
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-1 text-[10.5px] font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>刪框</span>
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {savingStatus !== "idle" && (
                      <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-600">
                        <Check className="h-3 w-3" />
                        {savingStatus === "saving" ? "儲存中" : "已存"}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setCanvasExpanded(true)}
                      className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-3 py-1 text-[11px] font-bold text-white shadow-sm transition hover:bg-blue-700"
                      title="切換全螢幕大畫布標註模式 [F]"
                    >
                      <Maximize2 className="h-3 w-3" />
                      <span>放大標記區 [F]</span>
                    </button>
                  </div>
                </div>

                {/* Row 2: Active Class Brush Pills + Split Segment + Prev/Next */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="mr-0.5 text-[10px] font-bold text-zinc-400">畫筆：</span>
                    {currentDataset.classes.map((cname, cid) => {
                      const st = getClassStyle(cid);
                      const active = activeClassId === cid;
                      return (
                        <button
                          key={`${cid}-${cname}`}
                          type="button"
                          onClick={() => setActiveClassId(cid)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold transition ${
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

                  <div className="flex items-center gap-1.5 shrink-0">
                    {currentItem && (
                      <div className="flex items-center rounded-full border border-zinc-200 bg-zinc-100/70 p-0.5 text-[10px] font-bold">
                        {(["train", "val", "test"] as const).map((sp) => (
                          <button
                            key={sp}
                            type="button"
                            onClick={() => persistItemChanges(currentItem.id, draftBoxes, sp)}
                            className={`rounded-full px-2 py-0.5 uppercase transition ${
                              currentItem.split === sp
                                ? sp === "val"
                                  ? "bg-amber-500 text-white"
                                  : sp === "test"
                                  ? "bg-emerald-600 text-white"
                                  : "bg-slate-900 text-white"
                                : "text-zinc-500 hover:text-zinc-800"
                            }`}
                          >
                            {sp}
                          </button>
                        ))}
                      </div>
                    )}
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
                        {currentFilteredIdx >= 0
                          ? `${currentFilteredIdx + 1}/${filteredItems.length}`
                          : "0/0"}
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
              </div>
            )}

            {/* Interactive Viewfinder Dark Stage (scrollable when zoomed > 100%) */}
            <div
              ref={stageContainerRef}
              onWheel={(e) => {
                if (!e.ctrlKey || !currentItem) return;
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.25 : -0.25;
                setZoomScale((z) =>
                  Math.max(0.5, Math.min(3.5, Number((z + delta).toFixed(2))))
                );
              }}
              className={`relative flex min-h-0 flex-1 overflow-auto rounded-2xl border ${
                canvasExpanded
                  ? "border-white/10 bg-[#05070B]"
                  : "border-slate-800/80 bg-[#0B0F17]"
              }`}
            >
              <ViewfinderReticles />

              {currentItem ? (
                <div
                  style={{ width: displaySize.w, height: displaySize.h }}
                  className="relative m-auto shrink-0 select-none shadow-2xl"
                >
                  <img
                    src={api.datasetItemImageUrl(currentItem.id)}
                    alt={currentItem.filename}
                    draggable={false}
                    className="block h-full w-full select-none"
                  />
                  <svg
                    ref={svgRef}
                    width={displaySize.w}
                    height={displaySize.h}
                    onPointerDown={handleSvgPointerDown}
                    onPointerMove={(e) => {
                      if (!dragStateRef.current) {
                        setHoverNorm(toNormCoords(e.clientX, e.clientY));
                      }
                    }}
                    onPointerLeave={() => {
                      if (!dragStateRef.current) setHoverNorm(null);
                    }}
                    className={`absolute inset-0 h-full w-full touch-none ${
                      toolMode === "draw" ? "cursor-crosshair" : "cursor-default"
                    }`}
                  >
                    {/* Crosshair guide in draw mode */}
                    {toolMode === "draw" && hoverNorm && !dragState && (
                      <g pointerEvents="none" opacity={0.45}>
                        <line
                          x1={hoverNorm.x * displaySize.w}
                          y1={0}
                          x2={hoverNorm.x * displaySize.w}
                          y2={displaySize.h}
                          stroke="#93c5fd"
                          strokeDasharray="4 4"
                          strokeWidth={1}
                        />
                        <line
                          x1={0}
                          y1={hoverNorm.y * displaySize.h}
                          x2={displaySize.w}
                          y2={hoverNorm.y * displaySize.h}
                          stroke="#93c5fd"
                          strokeDasharray="4 4"
                          strokeWidth={1}
                        />
                      </g>
                    )}

                    {/* All BBoxes layer */}
                    {draftBoxes.map((box, idx) => {
                      const st = getClassStyle(box.class_id);
                      const isSel = box.id === selectedBoxId;
                      const x = (box.x_center - box.width / 2) * displaySize.w;
                      const y = (box.y_center - box.height / 2) * displaySize.h;
                      const w = Math.max(4, box.width * displaySize.w);
                      const h = Math.max(4, box.height * displaySize.h);
                      const labelText = `#${idx + 1} ${
                        currentDataset.classes[box.class_id] ?? box.class_id
                      }`;
                      const labelY = y >= 18 ? y - 16 : y + 2;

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
                              width={Math.min(displaySize.w - x, Math.max(36, labelText.length * 6.3 + 10))}
                              height={15}
                              rx={3.5}
                              fill={st.hex}
                            />
                            <text
                              x={x + 4}
                              y={labelY + 10.5}
                              fill="#ffffff"
                              fontSize={10}
                              fontWeight={700}
                              fontFamily="ui-monospace, monospace"
                            >
                              {labelText}
                            </text>
                          </g>
                        </g>
                      );
                    })}

                    {/* Topmost 8-way resize handles for selected box (never occluded by other boxes) */}
                    {selectedBox &&
                      (() => {
                        const st = getClassStyle(selectedBox.class_id);
                        const x = (selectedBox.x_center - selectedBox.width / 2) * displaySize.w;
                        const y = (selectedBox.y_center - selectedBox.height / 2) * displaySize.h;
                        const w = Math.max(4, selectedBox.width * displaySize.w);
                        const h = Math.max(4, selectedBox.height * displaySize.h);
                        const handles: {
                          handle: ResizeHandle;
                          hx: number;
                          hy: number;
                          visW: number;
                          visH: number;
                          hitW: number;
                          hitH: number;
                          cursor: string;
                        }[] = [
                          { handle: "nw", hx: x, hy: y, visW: 10, visH: 10, hitW: 20, hitH: 20, cursor: "cursor-nwse-resize" },
                          { handle: "ne", hx: x + w, hy: y, visW: 10, visH: 10, hitW: 20, hitH: 20, cursor: "cursor-nesw-resize" },
                          { handle: "sw", hx: x, hy: y + h, visW: 10, visH: 10, hitW: 20, hitH: 20, cursor: "cursor-nesw-resize" },
                          { handle: "se", hx: x + w, hy: y + h, visW: 10, visH: 10, hitW: 20, hitH: 20, cursor: "cursor-nwse-resize" },
                          { handle: "n", hx: x + w / 2, hy: y, visW: 14, visH: 6, hitW: 24, hitH: 14, cursor: "cursor-ns-resize" },
                          { handle: "s", hx: x + w / 2, hy: y + h, visW: 14, visH: 6, hitW: 24, hitH: 14, cursor: "cursor-ns-resize" },
                          { handle: "w", hx: x, hy: y + h / 2, visW: 6, visH: 14, hitW: 14, hitH: 24, cursor: "cursor-ew-resize" },
                          { handle: "e", hx: x + w, hy: y + h / 2, visW: 6, visH: 14, hitW: 14, hitH: 24, cursor: "cursor-ew-resize" },
                        ];
                        return (
                          <g>
                            {handles.map((hd) => (
                              <g key={hd.handle}>
                                <rect
                                  x={hd.hx - hd.visW / 2}
                                  y={hd.hy - hd.visH / 2}
                                  width={hd.visW}
                                  height={hd.visH}
                                  rx={2}
                                  fill="#ffffff"
                                  stroke={st.hex}
                                  strokeWidth={2}
                                  pointerEvents="none"
                                />
                                {/* Generous transparent hit target */}
                                <rect
                                  x={hd.hx - hd.hitW / 2}
                                  y={hd.hy - hd.hitH / 2}
                                  width={hd.hitW}
                                  height={hd.hitH}
                                  fill="transparent"
                                  className={hd.cursor}
                                  onPointerDown={(e) =>
                                    handleHandlePointerDown(e, selectedBox, hd.handle)
                                  }
                                />
                              </g>
                            ))}
                          </g>
                        );
                      })()}

                    {/* Rubber-band preview while drawing */}
                    {dragState?.mode === "draw" && (
                      <rect
                        x={Math.min(dragState.startX, dragState.curX) * displaySize.w}
                        y={Math.min(dragState.startY, dragState.curY) * displaySize.h}
                        width={Math.abs(dragState.curX - dragState.startX) * displaySize.w}
                        height={Math.abs(dragState.curY - dragState.startY) * displaySize.h}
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
                <div className="m-auto text-center text-xs text-slate-400">
                  請從左側上傳圖片或從既有執行批次擷取影片影格
                </div>
              )}
            </div>

            <div
              className={`mt-1.5 flex items-center justify-between gap-2 text-[10px] ${
                canvasExpanded ? "text-slate-400" : "text-zinc-400"
              }`}
            >
              <span className="truncate font-mono">
                {currentItem
                  ? `${currentItem.filename} (${currentItem.width}×${currentItem.height})`
                  : "拖拉四角/四邊縮放框線"}
              </span>
              <span className="hidden truncate font-mono sm:inline">
                拖曳四角/四邊縮放 · Ctrl+滾輪縮放 · ←/→ 換張 · F {canvasExpanded ? "退出全螢幕" : "全螢幕"} · 1~9 切類 · Delete 刪框
              </span>
            </div>
          </div>

          {/* Right Column (248px, hidden in fullscreen mode): Class Manager & Box Inspector */}
          {!canvasExpanded && (
            <div className="flex min-h-0 flex-col gap-2.5">
              {/* Class Manager */}
              <div className="studio-panel flex flex-col p-2.5">
                <div className="mb-2 flex items-center justify-between border-b border-zinc-100 pb-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                    <Tag className="h-3.5 w-3.5 text-blue-600" />
                    <span>類別詞典 ({currentDataset.classes.length})</span>
                  </span>
                  <span className="text-[10px] text-zinc-400">雙擊可改名</span>
                </div>

                <div className="mb-2 flex gap-1.5">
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
                      在中央畫布拖曳滑鼠框選目標物件。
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
                                  b.id === box.id
                                    ? { ...b, class_id: cid, source: "manual" as const }
                                    : b
                                );
                                draftBoxesRef.current = next;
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
          )}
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

      {/* Custom Train / Val / Test Split Modal */}
      {splitModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <form onSubmit={handleApplyCustomSplit} className="studio-panel w-full max-w-md overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
              <div className="flex items-center gap-2">
                <Scissors className="h-4 w-4 text-amber-600" />
                <h3 className="text-sm font-extrabold text-slate-900">
                  自訂 Train / Val / Test 切分比例
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSplitModalOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-4 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {SPLIT_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setSplitTrainRatio(p.train);
                      setSplitValRatio(p.val);
                      setSplitTestRatio(p.test);
                    }}
                    className="rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[10px] font-semibold text-zinc-700 hover:border-amber-300 hover:bg-amber-50"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block font-bold text-slate-700">Train 權重/比例</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={splitTrainRatio}
                    onChange={(e) => setSplitTrainRatio(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-xl border border-zinc-200 px-2.5 py-1.5 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold text-amber-700">Val 權重/比例</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={splitValRatio}
                    onChange={(e) => setSplitValRatio(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-xl border border-zinc-200 px-2.5 py-1.5 font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-bold text-emerald-700">Test 權重/比例</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={splitTestRatio}
                    onChange={(e) => setSplitTestRatio(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full rounded-xl border border-zinc-200 px-2.5 py-1.5 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-3">
                <div className="flex items-center justify-between text-[11px] font-bold text-zinc-700">
                  <span>預計分配結果（共 {items.length} 張）</span>
                  <span className="font-mono text-zinc-500">
                    總和：{splitTrainRatio + splitValRatio + splitTestRatio}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center font-mono text-xs">
                  <div className="rounded-lg bg-slate-200/70 py-1.5 font-bold text-slate-800">
                    Train {splitPreview.train} 張
                  </div>
                  <div className="rounded-lg bg-amber-100 py-1.5 font-bold text-amber-800">
                    Val {splitPreview.val} 張
                  </div>
                  <div className="rounded-lg bg-emerald-100 py-1.5 font-bold text-emerald-800">
                    Test {splitPreview.test} 張
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-zinc-100 bg-zinc-50/70 px-4 py-3">
              <button
                type="button"
                onClick={() => setSplitModalOpen(false)}
                className="rounded-full border border-zinc-200 bg-white px-4 py-1.5 text-xs font-semibold text-zinc-700"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={splitTrainRatio + splitValRatio + splitTestRatio <= 0}
                className="rounded-full bg-slate-900 px-4 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                套用比例切分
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

              <div className="rounded-xl border border-zinc-200/80 bg-zinc-50 p-2.5">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={frameOnlyAlerts}
                    onChange={(e) => setFrameOnlyAlerts(e.target.checked)}
                  />
                  <span className="font-semibold text-zinc-800">僅擷取觸發異常區間影格</span>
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
