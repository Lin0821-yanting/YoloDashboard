import React, { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Eye, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { api } from "../api/client";
import { ImageOpCatalogItem, ImageOpInstance } from "../types";

interface PreprocessOpsPanelProps {
  ops: ImageOpInstance[];
  onChangeOps: (ops: ImageOpInstance[]) => void;
  rawPreviewB64?: string;
  processedPreviewB64?: string;
  onPreview?: () => void;
  previewLoading?: boolean;
  hasSource?: boolean;
  alwaysExpanded?: boolean;
}

export const PreprocessOpsPanel: React.FC<PreprocessOpsPanelProps> = ({
  ops,
  onChangeOps,
  rawPreviewB64,
  processedPreviewB64,
  onPreview,
  previewLoading = false,
  hasSource = false,
  alwaysExpanded = false,
}) => {
  const [expanded, setExpanded] = useState(alwaysExpanded || ops.length > 0);
  const [catalog, setCatalog] = useState<ImageOpCatalogItem[]>([]);
  const [selectedOp, setSelectedOp] = useState("clahe");

  useEffect(() => {
    api
      .getImageModels()
      .then((res) => {
        setCatalog(res.ops_catalog || []);
        if (res.ops_catalog?.length && !res.ops_catalog.some((c) => c.op === selectedOp)) {
          setSelectedOp(res.ops_catalog[0].op);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (ops.length > 0) setExpanded(true);
  }, [ops.length]);

  const catalogMap = useMemo(() => {
    const map: Record<string, ImageOpCatalogItem> = {};
    for (const item of catalog) {
      map[item.op] = item;
    }
    return map;
  }, [catalog]);

  const enabledCount = ops.filter((o) => o.enabled).length;

  const createOpInstance = (opKey: string, overrideParams?: Record<string, number | boolean>): ImageOpInstance => {
    const meta = catalogMap[opKey];
    const defaults: Record<string, number | boolean> = {};
    if (meta) {
      for (const [k, schema] of Object.entries(meta.params)) {
        defaults[k] = schema.default;
      }
    }
    return {
      uid: `${opKey}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      op: opKey,
      label: meta?.label || opKey,
      enabled: true,
      params: { ...defaults, ...(overrideParams || {}) },
    };
  };

  const addOp = (opKey: string, overrideParams?: Record<string, number | boolean>) => {
    onChangeOps([...ops, createOpInstance(opKey, overrideParams)]);
    setExpanded(true);
  };

  const moveOp = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= ops.length) return;
    const copy = [...ops];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    onChangeOps(copy);
  };

  const updateOpParam = (uid: string, key: string, val: number | boolean) => {
    onChangeOps(
      ops.map((item) =>
        item.uid === uid ? { ...item, params: { ...item.params, [key]: val } } : item
      )
    );
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70">
      {!alwaysExpanded && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2 text-xs text-slate-700 hover:bg-slate-100/70"
        >
          <span className="flex items-center gap-1.5 font-semibold text-slate-800">
            <SlidersHorizontal className="h-3.5 w-3.5 text-indigo-600" />
            <span>影片影像前處理管線</span>
          </span>
          <span className="flex items-center gap-2 text-[11px] text-slate-500">
            <span
              className={`rounded-full px-2 py-0.5 font-medium ${
                enabledCount > 0
                  ? "bg-indigo-100 text-indigo-700"
                  : "bg-slate-200/70 text-slate-500"
              }`}
            >
              {enabledCount > 0 ? `已啟用 ${enabledCount} 項` : "未啟用 · 原圖推論"}
            </span>
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
          </span>
        </button>
      )}

      {(alwaysExpanded || expanded) && (
        <div className={`space-y-3 bg-white p-3 text-xs ${alwaysExpanded ? "rounded-xl" : "border-t border-slate-200"}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-500">
              依序對每幀影片套用 OpenCV 前處理（如 CLAHE 提亮、高斯去噪、銳化、侵蝕膨脹）後再送入 YOLO 辨識。
            </p>
            {onPreview && (
              <button
                type="button"
                onClick={onPreview}
                disabled={previewLoading || !hasSource}
                className="flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-45"
              >
                <Eye className="h-3 w-3" />
                <span>{previewLoading ? "擷取預覽中..." : "預覽前處理效果"}</span>
              </button>
            )}
          </div>

          {/* Quick presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500">常用組合：</span>
            <button
              type="button"
              onClick={() => addOp("clahe", { clip_limit: 2.5, tile_size: 8 })}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              + 夜間提亮 (CLAHE)
            </button>
            <button
              type="button"
              onClick={() => addOp("gaussian_blur", { kernel_size: 5, sigma: 0 })}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              + 高斯去噪
            </button>
            <button
              type="button"
              onClick={() => addOp("sharpen", { strength: 1.5 })}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              + 輪廓銳化
            </button>
            <button
              type="button"
              onClick={() => addOp("brightness_contrast", { alpha: 1.25, beta: 15 })}
              className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              + 亮度對比強化
            </button>
            {ops.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeOps([])}
                className="ml-auto rounded-full px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50"
              >
                全部清空
              </button>
            )}
          </div>

          {/* Add arbitrary op */}
          <div className="flex items-center gap-2">
            <select
              value={selectedOp}
              onChange={(e) => setSelectedOp(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900"
            >
              {catalog.map((c) => (
                <option key={c.op} value={c.op}>
                  {c.label} — {c.description}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => addOp(selectedOp)}
              className="flex shrink-0 items-center gap-1 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>加入步驟</span>
            </button>
          </div>

          {/* Ordered pipeline list */}
          {ops.length > 0 && (
            <div className="space-y-2">
              {ops.map((item, idx) => {
                const schema = catalogMap[item.op]?.params || {};
                return (
                  <div
                    key={item.uid}
                    className={`rounded-lg border p-2.5 transition ${
                      item.enabled
                        ? "border-indigo-200/80 bg-indigo-50/30"
                        : "border-slate-200 bg-slate-50 opacity-65"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            onChangeOps(
                              ops.map((o) =>
                                o.uid === item.uid ? { ...o, enabled: e.target.checked } : o
                              )
                            )
                          }
                          className="h-3.5 w-3.5 accent-indigo-600"
                        />
                        <span className="font-mono text-[10px] text-slate-400">#{idx + 1}</span>
                        <span>{item.label || catalogMap[item.op]?.label || item.op}</span>
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => moveOp(idx, -1)}
                          disabled={idx === 0}
                          className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                          title="上移"
                        >
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveOp(idx, 1)}
                          disabled={idx === ops.length - 1}
                          className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                          title="下移"
                        >
                          <ArrowDown className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeOps(ops.filter((o) => o.uid !== item.uid))}
                          className="rounded p-1 text-rose-500 hover:bg-rose-50"
                          title="移除"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>

                    {Object.keys(schema).length > 0 && (
                      <div className="mt-2 grid grid-cols-2 gap-2 border-t border-slate-200/70 pt-2">
                        {Object.entries(schema).map(([pk, ps]) => {
                          const curVal = item.params[pk] ?? ps.default;
                          if (ps.type === "bool") {
                            return (
                              <label key={pk} className="flex items-center gap-1.5 text-[11px] text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={Boolean(curVal)}
                                  onChange={(e) => updateOpParam(item.uid, pk, e.target.checked)}
                                  className="h-3.5 w-3.5 accent-indigo-600"
                                />
                                <span>{ps.label}</span>
                              </label>
                            );
                          }
                          return (
                            <div key={pk} className="flex items-center gap-2">
                              <span className="shrink-0 text-[11px] text-slate-600">{ps.label}:</span>
                              <input
                                type="number"
                                min={ps.min}
                                max={ps.max}
                                step={ps.step}
                                value={Number(curVal)}
                                onChange={(e) => {
                                  const num =
                                    ps.type === "int"
                                      ? parseInt(e.target.value, 10)
                                      : parseFloat(e.target.value);
                                  if (Number.isFinite(num)) {
                                    updateOpParam(item.uid, pk, num);
                                  }
                                }}
                                className="w-full rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Side-by-side preview when available */}
          {enabledCount > 0 && rawPreviewB64 && processedPreviewB64 && (
            <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div>
                <div className="mb-1 text-[10px] font-semibold text-slate-500">原始影片首幀</div>
                <img
                  src={`data:image/jpeg;base64,${rawPreviewB64}`}
                  alt="Raw video preview"
                  className="max-h-36 w-full rounded border border-slate-200 object-contain bg-black"
                />
              </div>
              <div>
                <div className="mb-1 text-[10px] font-semibold text-indigo-700">前處理後（送入 YOLO）</div>
                <img
                  src={`data:image/jpeg;base64,${processedPreviewB64}`}
                  alt="Preprocessed video preview"
                  className="max-h-36 w-full rounded border border-indigo-200 object-contain bg-black"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
