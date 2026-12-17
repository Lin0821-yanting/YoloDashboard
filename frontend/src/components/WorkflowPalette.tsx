import React, { useMemo, useState } from "react";
import {
  Camera,
  Code2,
  FolderOpen,
  GripVertical,
  Pentagon,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Slash,
  SlidersHorizontal,
  Video,
} from "lucide-react";
import { ImageOpCatalogItem, ProjectRuleConfig, RuleMeta } from "../types";
import { PaletteBlock } from "./WorkflowTypes";

interface WorkflowPaletteProps {
  opsCatalog: ImageOpCatalogItem[];
  rules: RuleMeta[];
  activeRuleConfigs: ProjectRuleConfig[];
  onAddBlock: (block: PaletteBlock) => void;
  onDragStartBlock: (block: PaletteBlock | null) => void;
  onOpenRuleEditor: () => void;
  onReloadRules: () => void;
}

const SOURCE_BLOCKS: PaletteBlock[] = [
  { category: "source", sourceType: "folder", label: "資料夾批次影片", desc: "掃描整資料夾 mp4 / avi" },
  { category: "source", sourceType: "video", label: "單一影片檔", desc: "指定單部影片測試" },
  { category: "source", sourceType: "webcam", label: "本機 Webcam", desc: "即時攝影機串流 (0)" },
  { category: "source", sourceType: "rtsp", label: "RTSP 網路串流", desc: "IP Cam 即時連線" },
];

const ROI_BLOCKS: PaletteBlock[] = [
  { category: "roi", drawMode: "polygon", label: "ROI 警戒多邊形", desc: "框選停留／禁區範圍 (zone)" },
  { category: "roi", drawMode: "line", label: "虛擬越線計數線", desc: "設定雙向進出統計線 (line)" },
];

export const WorkflowPalette: React.FC<WorkflowPaletteProps> = ({
  opsCatalog,
  rules,
  activeRuleConfigs,
  onAddBlock,
  onDragStartBlock,
  onOpenRuleEditor,
  onReloadRules,
}) => {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const preprocessBlocks = useMemo<PaletteBlock[]>(
    () =>
      opsCatalog.map((op) => ({
        category: "preprocess",
        op: op.op,
        label: op.label,
        desc: op.description,
      })),
    [opsCatalog]
  );

  const ruleBlocks = useMemo<PaletteBlock[]>(
    () =>
      rules.map((r) => ({
        category: "rule",
        ruleId: r.rule_id,
        label: r.name,
        desc: r.description,
        source: r.source,
      })),
    [rules]
  );

  const filterBlocks = (items: PaletteBlock[]) =>
    !q
      ? items
      : items.filter(
          (b) => b.label.toLowerCase().includes(q) || b.desc.toLowerCase().includes(q)
        );

  const filteredSources = filterBlocks(SOURCE_BLOCKS);
  const filteredPreprocess = filterBlocks(preprocessBlocks);
  const filteredRois = filterBlocks(ROI_BLOCKS);
  const filteredRules = filterBlocks(ruleBlocks);

  const enabledRuleIds = useMemo(
    () => new Set(activeRuleConfigs.filter((r) => r.enabled).map((r) => r.rule_id)),
    [activeRuleConfigs]
  );

  const renderDraggableCard = (
    block: PaletteBlock,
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
      title="拖曳至右側流程畫布，或直接點擊加入"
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
      <div className="mb-2.5 flex items-center justify-between">
        <div>
          <h2 className="text-xs font-bold tracking-tight text-zinc-900">可用功能積木庫</h2>
          <p className="text-[10px] text-zinc-400">拖拉至右側流程節點，或點擊 ＋ 加入</p>
        </div>
      </div>

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜尋前處理、ROI、規則..."
          className="w-full rounded-full border border-zinc-200/80 bg-zinc-50/80 py-1.5 pl-8 pr-3 text-xs text-zinc-800 transition focus:border-indigo-400 focus:bg-white focus:outline-none"
        />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
        {/* 1. Sources */}
        {filteredSources.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
              <span>1. 輸入來源切換</span>
            </div>
            <div className="space-y-1.5">
              {filteredSources.map((b) =>
                renderDraggableCard(
                  b,
                  `src-${b.category === "source" ? b.sourceType : b.label}`,
                  "bg-sky-50 text-sky-600",
                  b.category === "source" && b.sourceType === "folder" ? (
                    <FolderOpen className="h-3.5 w-3.5" />
                  ) : b.category === "source" && b.sourceType === "webcam" ? (
                    <Camera className="h-3.5 w-3.5" />
                  ) : (
                    <Video className="h-3.5 w-3.5" />
                  )
                )
              )}
            </div>
          </div>
        )}

        {/* 2. Preprocessing Filters */}
        {filteredPreprocess.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-500" />
              <span>2. 影像前處理濾鏡</span>
            </div>
            <div className="space-y-1.5">
              {filteredPreprocess.map((b) =>
                renderDraggableCard(
                  b,
                  `op-${b.category === "preprocess" ? b.op : b.label}`,
                  "bg-indigo-50 text-indigo-600",
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                )
              )}
            </div>
          </div>
        )}

        {/* 3. Spatial ROIs & Lines */}
        {filteredRois.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-violet-500" />
              <span>3. 空間區域與越線</span>
            </div>
            <div className="space-y-1.5">
              {filteredRois.map((b) =>
                renderDraggableCard(
                  b,
                  `roi-${b.category === "roi" ? b.drawMode : b.label}`,
                  b.category === "roi" && b.drawMode === "line"
                    ? "bg-amber-50 text-amber-600"
                    : "bg-violet-50 text-violet-600",
                  b.category === "roi" && b.drawMode === "line" ? (
                    <Slash className="h-3.5 w-3.5" />
                  ) : (
                    <Pentagon className="h-3.5 w-3.5" />
                  )
                )
              )}
            </div>
          </div>
        )}

        {/* 4. Rules */}
        {filteredRules.length > 0 && (
          <div>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <span className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-zinc-400 uppercase">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span>4. 邏輯判斷規則</span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onOpenRuleEditor}
                  className="flex items-center gap-0.5 rounded-full border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-zinc-600 hover:bg-zinc-50"
                  title="線上編寫自訂 Python 規則"
                >
                  <Code2 className="h-2.5 w-2.5 text-indigo-600" />
                  <span>.py</span>
                </button>
                <button
                  type="button"
                  onClick={onReloadRules}
                  className="rounded-full border border-zinc-200 bg-white p-1 text-zinc-500 hover:bg-zinc-50"
                  title="重新載入自訂規則"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                </button>
              </div>
            </div>
            <div className="space-y-1.5">
              {filteredRules.map((b) =>
                renderDraggableCard(
                  b,
                  `rule-${b.category === "rule" ? b.ruleId : b.label}`,
                  b.category === "rule" && b.source === "custom"
                    ? "bg-purple-50 text-purple-600"
                    : "bg-rose-50 text-rose-600",
                  <ShieldAlert className="h-3.5 w-3.5" />,
                  b.category === "rule" && enabledRuleIds.has(b.ruleId) ? "啟用中" : undefined
                )
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
