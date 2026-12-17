import React, { useMemo, useState } from "react";
import {
  Camera,
  Cpu,
  Film,
  GripVertical,
  Image as ImageIcon,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { ImageModelsResponse } from "../types";
import { ImagePaletteBlock } from "./WorkflowTypes";

interface ImageWorkflowPaletteProps {
  catalog: ImageModelsResponse | null;
  activeModelName: string;
  onAddBlock: (block: ImagePaletteBlock) => void;
  onDragStartBlock: (block: ImagePaletteBlock | null) => void;
}

const INPUT_BLOCKS: ImagePaletteBlock[] = [
  {
    category: "input",
    mediaTab: "images",
    label: "多張圖片批次辨識",
    desc: "上傳或拖入多張圖片同步預覽與比對",
  },
  {
    category: "input",
    mediaTab: "video",
    label: "影片檔即時串流辨識",
    desc: "逐幀套用前處理並輸出完整辨識影片",
  },
  {
    category: "input",
    mediaTab: "video",
    presetUri: "0",
    label: "本機 Webcam / RTSP",
    desc: "連線攝影機鏡頭 (0) 或串流位址",
  },
];

const QUICK_MODELS: ImagePaletteBlock[] = [
  {
    category: "model",
    mode: "preset",
    family: "yolo11",
    task: "det",
    size: "n",
    label: "YOLO11 Nano (det)",
    desc: "極速物件框偵測 (yolo11n.pt)",
  },
  {
    category: "model",
    mode: "preset",
    family: "yolo11",
    task: "det",
    size: "s",
    label: "YOLO11 Small (det)",
    desc: "均衡精度物件偵測 (yolo11s.pt)",
  },
  {
    category: "model",
    mode: "preset",
    family: "yolo11",
    task: "seg",
    size: "n",
    label: "YOLO11 Nano Seg (seg)",
    desc: "輕量實例分割遮罩 (yolo11n-seg.pt)",
  },
  {
    category: "model",
    mode: "preset",
    family: "yolov8",
    task: "det",
    size: "n",
    label: "YOLOv8 Nano (det)",
    desc: "經典輕量偵測模型 (yolov8n.pt)",
  },
];

export const ImageWorkflowPalette: React.FC<ImageWorkflowPaletteProps> = ({
  catalog,
  activeModelName,
  onAddBlock,
  onDragStartBlock,
}) => {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const preprocessBlocks = useMemo<ImagePaletteBlock[]>(
    () =>
      (catalog?.ops_catalog || []).map((op) => ({
        category: "preprocess",
        op: op.op,
        label: op.label,
        desc: op.description,
      })),
    [catalog]
  );

  const modelBlocks = useMemo<ImagePaletteBlock[]>(() => {
    const local = (catalog?.local_models || []).map<ImagePaletteBlock>((m) => ({
      category: "model",
      mode: "custom",
      modelPath: m.path,
      label: `本機權重 (${m.name})`,
      desc: m.path,
    }));
    return [...QUICK_MODELS, ...local];
  }, [catalog]);

  const filterList = (items: ImagePaletteBlock[]) =>
    !q
      ? items
      : items.filter(
          (b) => b.label.toLowerCase().includes(q) || b.desc.toLowerCase().includes(q)
        );

  const filteredInputs = filterList(INPUT_BLOCKS);
  const filteredOps = filterList(preprocessBlocks);
  const filteredModels = filterList(modelBlocks);

  const renderCard = (
    block: ImagePaletteBlock,
    key: string,
    accentClass: string,
    icon: React.ReactNode,
    badge?: string
  ) => (
    <div
      key={key}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData("text/plain", JSON.stringify(block));
        onDragStartBlock(block);
      }}
      onDragEnd={() => onDragStartBlock(null)}
      onClick={() => onAddBlock(block)}
      className="group flex cursor-grab items-center justify-between gap-2 rounded-xl border border-zinc-200/80 bg-white px-2.5 py-2 text-xs transition hover:border-indigo-300 hover:bg-indigo-50/35 active:cursor-grabbing"
      title="拖曳至流程畫布對應步驟，或直接點擊加入"
    >
      <div className="flex min-w-0 items-center gap-2">
        <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition group-hover:text-indigo-400" />
        <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${accentClass}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-semibold text-zinc-800">{block.label}</span>
            {badge && (
              <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">
                {badge}
              </span>
            )}
          </div>
          <p className="truncate text-[10px] text-zinc-400">{block.desc}</p>
        </div>
      </div>
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 text-zinc-400 transition group-hover:border-indigo-300 group-hover:bg-indigo-600 group-hover:text-white">
        <Plus className="h-3 w-3" />
      </span>
    </div>
  );

  return (
    <aside className="studio-panel col-span-3 flex flex-col overflow-hidden p-3.5" translate="no">
      <div className="mb-2.5">
        <h2 className="text-xs font-bold tracking-tight text-zinc-900">可用影像與 AI 積木庫</h2>
        <p className="text-[10px] text-zinc-400">拖拉至中央流程節點，或點擊 ＋ 串接</p>
      </div>

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜尋濾鏡、高斯、CLAHE、模型..."
          className="w-full rounded-full border border-zinc-200/80 bg-zinc-50/80 py-1.5 pl-8 pr-3 text-xs text-zinc-800 transition focus:border-indigo-400 focus:bg-white focus:outline-none"
        />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
        {/* 1. Inputs */}
        {filteredInputs.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
              <span>1. 影像／串流來源</span>
            </div>
            <div className="space-y-1.5">
              {filteredInputs.map((b, i) =>
                renderCard(
                  b,
                  `in-${i}`,
                  "bg-sky-50 text-sky-600",
                  b.category === "input" && b.presetUri ? (
                    <Camera className="h-3.5 w-3.5" />
                  ) : b.category === "input" && b.mediaTab === "video" ? (
                    <Film className="h-3.5 w-3.5" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5" />
                  )
                )
              )}
            </div>
          </div>
        )}

        {/* 2. Preprocess filters */}
        {filteredOps.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              <span>2. 影像前處理濾鏡 ({filteredOps.length})</span>
            </div>
            <div className="space-y-1.5">
              {filteredOps.map((b) =>
                renderCard(
                  b,
                  `op-${b.category === "preprocess" ? b.op : b.label}`,
                  "bg-indigo-50 text-indigo-600",
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                )
              )}
            </div>
          </div>
        )}

        {/* 3. YOLO Models */}
        {filteredModels.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-900" />
              <span>3. YOLO 模型積木</span>
            </div>
            <div className="space-y-1.5">
              {filteredModels.map((b, i) => {
                const targetName =
                  b.category === "model"
                    ? b.mode === "custom"
                      ? b.modelPath
                      : `${b.family}${b.size}${b.task === "seg" ? "-seg" : ""}.pt`
                    : "";
                const active = Boolean(targetName && targetName === activeModelName);
                return renderCard(
                  b,
                  `mdl-${i}`,
                  "bg-zinc-900 text-white",
                  <Cpu className="h-3.5 w-3.5" />,
                  active ? "使用中" : undefined
                );
              })}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
