import React, { useMemo, useState } from "react";
import { Activity, Check, Gauge, Layers, Sparkles, X, Zap } from "lucide-react";
import { api } from "../api/client";
import { MultiRuleSweepResult, StrideBenchmarkResult, SweepPoint, SweepResult } from "../types";

interface EvalSweepModalProps {
  runId: string;
  initialIouThreshold?: number;
  initialToleranceSec?: number;
  onClose: () => void;
  onApplyParams: (ruleId: string, params: Record<string, unknown>) => Promise<void>;
  onApplyAllParams?: (items: { ruleId: string; params: Record<string, unknown> }[]) => Promise<void>;
}

const RULE_COLOR_MAP: Record<string, { label: string; stroke: string; badge: string }> = {
  "builtin.roi_zone": {
    label: "ROI 停留警報",
    stroke: "#7c3aed",
    badge: "border-violet-200 bg-violet-50 text-violet-800",
  },
  "builtin.line_crossing": {
    label: "虛擬越線 (人流)",
    stroke: "#d97706",
    badge: "border-amber-200 bg-amber-50 text-amber-800",
  },
  "builtin.threshold_filter": {
    label: "目標防抖警報",
    stroke: "#0284c7",
    badge: "border-sky-200 bg-sky-50 text-sky-800",
  },
  "builtin.littering": {
    label: "亂丟物品 (人-物)",
    stroke: "#e11d48",
    badge: "border-rose-200 bg-rose-50 text-rose-800",
  },
  "custom.littering": {
    label: "亂丟物品 (自訂)",
    stroke: "#e11d48",
    badge: "border-rose-200 bg-rose-50 text-rose-800",
  },
};

function getRuleStyle(ruleId: string) {
  return (
    RULE_COLOR_MAP[ruleId] || {
      label: ruleId.replace("builtin.", ""),
      stroke: "#4f46e5",
      badge: "border-indigo-200 bg-indigo-50 text-indigo-800",
    }
  );
}

export const EvalSweepModal: React.FC<EvalSweepModalProps> = ({
  runId,
  initialIouThreshold = 0.5,
  initialToleranceSec = 0.0,
  onClose,
  onApplyParams,
  onApplyAllParams,
}) => {
  const [activeTab, setActiveTab] = useState<"sweep_all" | "sweep_one" | "benchmark">("sweep_all");

  // Shared strict academic criterion state
  const [iouThreshold, setIouThreshold] = useState<number>(initialIouThreshold);
  const [toleranceSec, setToleranceSec] = useState<number>(initialToleranceSec);

  // Multi-rule parallel sweep state
  const [loadingAll, setLoadingAll] = useState(false);
  const [allSweepData, setAllSweepData] = useState<MultiRuleSweepResult | null>(null);
  const [focusedRuleId, setFocusedRuleId] = useState<string>("");

  // Single-rule custom sweep state
  const [loadingSweep, setLoadingSweep] = useState(false);
  const [sweepData, setSweepData] = useState<SweepResult | null>(null);
  const [selectedRuleId, setSelectedRuleId] = useState<string>("");
  const [customGridInputs, setCustomGridInputs] = useState<Record<string, string>>({});
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [applying, setApplying] = useState(false);

  const [loadingBench, setLoadingBench] = useState(false);
  const [benchData, setBenchData] = useState<StrideBenchmarkResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const parseCustomGrid = (): Record<string, unknown[]> | undefined => {
    const entries = Object.entries(customGridInputs).filter(([, raw]) => raw.trim().length > 0);
    if (entries.length === 0) return undefined;
    const out: Record<string, unknown[]> = {};
    for (const [k, raw] of entries) {
      const nums = raw
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      if (nums.length > 0) {
        out[k] = Array.from(new Set(nums));
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };

  const handleRunSweepAll = async () => {
    setLoadingAll(true);
    setErrorMsg("");
    try {
      const res = await api.sweepAllRules(runId, {
        iou_threshold: iouThreshold,
        tolerance_sec: toleranceSec,
      });
      setAllSweepData(res);
      if (res.sweeps.length > 0 && !focusedRuleId) {
        setFocusedRuleId(res.sweeps[0].rule_id);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingAll(false);
    }
  };

  const handleRunSweepOne = async (overrideRuleId?: string, ignoreCustom = false) => {
    setLoadingSweep(true);
    setErrorMsg("");
    try {
      const targetRule = overrideRuleId !== undefined ? overrideRuleId : selectedRuleId;
      const customGrid = ignoreCustom ? undefined : parseCustomGrid();
      const res = await api.sweepRun(runId, {
        rule_id: targetRule || undefined,
        param_grid: customGrid,
        iou_threshold: iouThreshold,
        tolerance_sec: toleranceSec,
      });
      setSweepData(res);
      setSelectedRuleId(res.rule_id);
      if (res.default_grid) {
        const nextInputs: Record<string, string> = {};
        for (const [k, vals] of Object.entries(res.default_grid)) {
          nextInputs[k] = vals.join(", ");
        }
        setCustomGridInputs(nextInputs);
      }
      const bestIdx = res.results.findIndex(
        (pt) => JSON.stringify(pt.params) === JSON.stringify(res.best.params)
      );
      setSelectedIdx(bestIdx);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingSweep(false);
    }
  };

  const handleRunBench = async () => {
    setLoadingBench(true);
    setErrorMsg("");
    try {
      const res = await api.benchmarkRun(runId);
      setBenchData(res);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingBench(false);
    }
  };

  const handleApply = async (ruleId: string, pt: SweepPoint) => {
    setApplying(true);
    try {
      await onApplyParams(ruleId, pt.params);
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const handleApplyAllBest = async () => {
    if (!allSweepData) return;
    setApplying(true);
    try {
      const items = allSweepData.sweeps
        .filter((s) => s.gt_count > 0)
        .map((s) => ({ ruleId: s.rule_id, params: s.best.params }));
      if (items.length === 0) return;
      if (onApplyAllParams) {
        await onApplyAllParams(items);
      } else {
        for (const it of items) {
          await onApplyParams(it.ruleId, it.params);
        }
      }
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const focusedSweep = useMemo(() => {
    if (!allSweepData) return null;
    return (
      allSweepData.sweeps.find((s) => s.rule_id === focusedRuleId) ||
      allSweepData.sweeps[0] ||
      null
    );
  }, [allSweepData, focusedRuleId]);

  const W = 440;
  const H = 250;
  const PAD = 36;

  const renderPrSvg = (curves: { ruleId: string; results: SweepPoint[]; best: SweepPoint }[]) => (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg bg-zinc-50/80">
      {[0.25, 0.5, 0.75, 1.0].map((v) => {
        const x = PAD + v * (W - 2 * PAD);
        const y = H - PAD - v * (H - 2 * PAD);
        return (
          <g key={v}>
            <line x1={PAD} y1={y} x2={W - PAD} y2={y} stroke="#e4e4e7" strokeDasharray="3 3" />
            <line x1={x} y1={PAD} x2={x} y2={H - PAD} stroke="#e4e4e7" strokeDasharray="3 3" />
            <text x={PAD - 6} y={y + 3} textAnchor="end" fontSize="9" fill="#71717a">
              {v.toFixed(2)}
            </text>
            <text x={x} y={H - PAD + 11} textAnchor="middle" fontSize="9" fill="#71717a">
              {v.toFixed(2)}
            </text>
          </g>
        );
      })}
      <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#71717a" strokeWidth="1.2" />
      <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#71717a" strokeWidth="1.2" />
      <text x={W / 2} y={H - 5} textAnchor="middle" fontSize="10" fill="#52525b">
        Recall (召回率)
      </text>
      <text
        x={12}
        y={H / 2}
        textAnchor="middle"
        fontSize="10"
        fill="#52525b"
        transform={`rotate(-90 12 ${H / 2})`}
      >
        Precision (精確率)
      </text>

      {curves.map((curve) => {
        const style = getRuleStyle(curve.ruleId);
        const uniqueMap = new Map<
          string,
          { recall: number; precision: number; indices: number[] }
        >();
        curve.results.forEach((pt, idx) => {
          const key = `${pt.recall.toFixed(4)}:${pt.precision.toFixed(4)}`;
          const entry = uniqueMap.get(key) || {
            recall: pt.recall,
            precision: pt.precision,
            indices: [],
          };
          entry.indices.push(idx);
          uniqueMap.set(key, entry);
        });
        const clusters = Array.from(uniqueMap.values()).sort(
          (a, b) => a.recall - b.recall || b.precision - a.precision
        );
        const polyPts = clusters
          .map(
            (c) =>
              `${(PAD + c.recall * (W - 2 * PAD)).toFixed(1)},${(
                H -
                PAD -
                c.precision * (H - 2 * PAD)
              ).toFixed(1)}`
          )
          .join(" ");

        return (
          <g key={curve.ruleId}>
            {clusters.length > 1 && (
              <polyline
                fill="none"
                stroke={style.stroke}
                strokeWidth="2"
                strokeOpacity="0.8"
                points={polyPts}
              />
            )}
            {clusters.map((cluster, ci) => {
              const cx = PAD + cluster.recall * (W - 2 * PAD);
              const cy = H - PAD - cluster.precision * (H - 2 * PAD);
              const hasBest = cluster.indices.some(
                (idx) => JSON.stringify(curve.results[idx].params) === JSON.stringify(curve.best.params)
              );
              const firstIdx = cluster.indices[0];
              const isSel = curves.length === 1 && cluster.indices.includes(selectedIdx);
              const labelSummaries = cluster.indices
                .slice(0, 5)
                .map((idx) =>
                  Object.entries(curve.results[idx].params)
                    .map(([k, v]) => `${k}=${v}`)
                    .join(", ")
                )
                .join("\n");
              return (
                <g
                  key={ci}
                  className="cursor-pointer"
                  onClick={() => {
                    if (curves.length === 1) setSelectedIdx(firstIdx);
                    else setFocusedRuleId(curve.ruleId);
                  }}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={hasBest ? 6.5 : isSel ? 5.5 : 4.5}
                    fill={hasBest ? "#10b981" : style.stroke}
                    fillOpacity={0.9}
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  >
                    <title>
                      {`[${style.label}] P:${(cluster.precision * 100).toFixed(1)}% R:${(
                        cluster.recall * 100
                      ).toFixed(1)}% (${cluster.indices.length} 組)\n${labelSummaries}`}
                    </title>
                  </circle>
                  {cluster.indices.length > 1 && (
                    <text x={cx + 7} y={cy - 5} fontSize="9" fontWeight="600" fill={style.stroke}>
                      ×{cluster.indices.length}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );

  const renderAcademicCriteriaBar = () => (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-bold text-zinc-700">區間配對嚴謹度：</span>
        {[
          { label: "嚴格重疊 (tIoU ≥ 0.5 · 0s)", iou: 0.5, tol: 0.0 },
          { label: "標準區間 (tIoU ≥ 0.3 · 0s)", iou: 0.3, tol: 0.0 },
          { label: "寬容邊界 (tIoU ≥ 0.1 · ±0.5s)", iou: 0.1, tol: 0.5 },
        ].map((preset) => {
          const active =
            Math.abs(iouThreshold - preset.iou) < 1e-3 &&
            Math.abs(toleranceSec - preset.tol) < 1e-3;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setIouThreshold(preset.iou);
                setToleranceSec(preset.tol);
              }}
              className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                active
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2 font-mono">
        <label className="flex items-center gap-1 text-zinc-600">
          <span>tIoU≥</span>
          <input
            type="number"
            min="0.05"
            max="0.95"
            step="0.05"
            value={iouThreshold}
            onChange={(e) => setIouThreshold(Math.max(0.05, Math.min(0.95, Number(e.target.value) || 0.5)))}
            className="w-14 rounded border border-zinc-200 px-1.5 py-0.5 text-center text-zinc-900"
          />
        </label>
        <label className="flex items-center gap-1 text-zinc-600">
          <span>±誤差(s)</span>
          <input
            type="number"
            min="0"
            max="5"
            step="0.5"
            value={toleranceSec}
            onChange={(e) => setToleranceSec(Math.max(0, Math.min(5, Number(e.target.value) || 0)))}
            className="w-14 rounded border border-zinc-200 px-1.5 py-0.5 text-center text-zinc-900"
          />
        </label>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs">
      <div className="studio-panel flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-bold text-zinc-900">參數網格掃描、PR 分佈圖與跳幀基準分析</h2>
            <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5 text-xs">
              <button
                onClick={() => setActiveTab("sweep_all")}
                className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                  activeTab === "sweep_all"
                    ? "bg-white text-zinc-900 shadow-xs"
                    : "text-zinc-500"
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-indigo-600" />
                <span>全規則並列 PR</span>
              </button>
              <button
                onClick={() => setActiveTab("sweep_one")}
                className={`flex items-center gap-1 rounded-full px-3 py-1 font-semibold transition ${
                  activeTab === "sweep_one"
                    ? "bg-white text-zinc-900 shadow-xs"
                    : "text-zinc-500"
                }`}
              >
                <Activity className="h-3.5 w-3.5 text-indigo-600" />
                <span>單規則自訂調參</span>
              </button>
              <button
                onClick={() => setActiveTab("benchmark")}
                className={`rounded-full px-3 py-1 font-semibold transition ${
                  activeTab === "benchmark"
                    ? "bg-white text-zinc-900 shadow-xs"
                    : "text-zinc-500"
                }`}
              >
                <span>跳幀速度基準</span>
              </button>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-5 text-xs">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-rose-700">
              {errorMsg}
            </div>
          )}

          {activeTab !== "benchmark" && renderAcademicCriteriaBar()}

          {activeTab === "sweep_all" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
                <div>
                  <div className="font-bold text-zinc-900">
                    全規則同步並列掃描（ROI 停留 ✕ 人流越線 獨立對比各自 GT）
                  </div>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    針對每條啟用規則獨立比對各自 GT 繪製網格參數 PR 分佈圖並計算網格 PR 單調包絡面積 (Grid-PR AUC)；區間型採 tIoU，越線採瞬時窗落點判定。
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {allSweepData && allSweepData.sweeps.some((s) => s.gt_count > 0) && (
                    <button
                      onClick={handleApplyAllBest}
                      disabled={applying}
                      className="rounded-full border border-emerald-300 bg-emerald-50 px-3.5 py-2 font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      {applying ? "套用中..." : "一鍵套用所有最佳參數並重算"}
                    </button>
                  )}
                  <button
                    onClick={handleRunSweepAll}
                    disabled={loadingAll}
                    className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-2 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{loadingAll ? "計算全規則 PR..." : "計算全規則 PR 與 AP"}</span>
                  </button>
                </div>
              </div>

              {allSweepData && (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3">
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700">
                        <Zap className="h-3.5 w-3.5" /> Macro Grid-AUC (網格包絡面積)
                      </div>
                      <div className="mt-1 font-mono text-lg font-extrabold text-indigo-900">
                        {(allSweepData.macro_ap * 100).toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-indigo-700/80">
                        跨規則平均值（僅計已標註 GT 規則）
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3">
                      <div className="text-[11px] font-semibold text-emerald-700">Macro-F1 最佳總分</div>
                      <div className="mt-1 font-mono text-lg font-bold text-emerald-900">
                        {(allSweepData.macro_f1 * 100).toFixed(1)}%
                      </div>
                      <div className="text-[10px] text-emerald-700">
                        標準：tIoU ≥ {allSweepData.iou_threshold} · ±{allSweepData.tolerance_sec}s
                      </div>
                    </div>
                    {allSweepData.sweeps.map((sw) => {
                      const style = getRuleStyle(sw.rule_id);
                      const isSel = focusedSweep?.rule_id === sw.rule_id;
                      return (
                        <div
                          key={sw.rule_id}
                          onClick={() => setFocusedRuleId(sw.rule_id)}
                          className={`cursor-pointer rounded-xl border p-3 transition ${
                            isSel
                              ? "border-indigo-500 bg-white ring-2 ring-indigo-500/20"
                              : "border-zinc-200 bg-white hover:border-zinc-300"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${style.badge}`}>
                              {style.label}
                            </span>
                            <span className="font-mono text-[10px] text-zinc-400">
                              GT={sw.gt_count}
                            </span>
                          </div>
                          <div className="mt-1.5 font-mono text-sm font-bold text-zinc-900">
                            AP {((sw.ap || 0) * 100).toFixed(1)}% · F1 {(sw.best.f1 * 100).toFixed(1)}%
                          </div>
                          <div className="truncate font-mono text-[10px] text-zinc-500">
                            P {(sw.best.precision * 100).toFixed(0)}% / R {(sw.best.recall * 100).toFixed(0)}%
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-12 gap-4">
                    <div className="col-span-5 rounded-xl border border-zinc-200 bg-white p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
                        <span className="font-bold text-zinc-800">多規則 Precision-Recall 疊加圖</span>
                        <div className="flex flex-wrap gap-2 text-[10px]">
                          {allSweepData.sweeps.map((sw) => {
                            const st = getRuleStyle(sw.rule_id);
                            return (
                              <span key={sw.rule_id} className="inline-flex items-center gap-1 font-medium text-zinc-600">
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: st.stroke }}
                                />
                                <span>{st.label}</span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                      {renderPrSvg(
                        allSweepData.sweeps.map((s) => ({
                          ruleId: s.rule_id,
                          results: s.results,
                          best: s.best,
                        }))
                      )}
                    </div>

                    <div className="col-span-7 flex max-h-64 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
                      <div className="flex items-center justify-between border-b border-zinc-100 bg-zinc-50 px-3 py-2">
                        <span className="font-bold text-zinc-800">
                          {focusedSweep ? `${getRuleStyle(focusedSweep.rule_id).label} 測試明細 (${focusedSweep.combo_count} 組)` : "明細"}
                        </span>
                        {focusedSweep && (
                          <button
                            onClick={() => handleApply(focusedSweep.rule_id, focusedSweep.best)}
                            disabled={applying}
                            className="rounded-full bg-zinc-900 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-indigo-600"
                          >
                            套用此規則最佳值
                          </button>
                        )}
                      </div>
                      <div className="flex-1 overflow-y-auto">
                        <table className="w-full text-left font-mono text-[11px]">
                          <thead className="sticky top-0 bg-zinc-50 text-zinc-500">
                            <tr>
                              <th className="px-2.5 py-1.5">參數</th>
                              <th className="px-2 py-1.5">警報</th>
                              <th className="px-2 py-1.5">TP/FP/FN</th>
                              <th className="px-2 py-1.5">P</th>
                              <th className="px-2 py-1.5">R</th>
                              <th className="px-2 py-1.5">F1</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {(focusedSweep?.results || []).map((pt, i) => (
                              <tr key={i} className="hover:bg-zinc-50">
                                <td className="px-2.5 py-1.5 text-zinc-800">
                                  {Object.entries(pt.params)
                                    .map(([k, v]) => `${k}=${v}`)
                                    .join(", ")}
                                </td>
                                <td className="px-2 py-1.5">{pt.total_alerts}</td>
                                <td className="px-2 py-1.5 text-zinc-500">
                                  {pt.tp}/{pt.fp}/{pt.fn}
                                </td>
                                <td className="px-2 py-1.5">{(pt.precision * 100).toFixed(0)}%</td>
                                <td className="px-2 py-1.5">{(pt.recall * 100).toFixed(0)}%</td>
                                <td className="px-2 py-1.5 font-bold text-indigo-700">
                                  {(pt.f1 * 100).toFixed(1)}%
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {activeTab === "sweep_one" && (
            <>
              <div className="space-y-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-zinc-900">單規則自訂網格掃描（免重跑 YOLO）</div>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      自訂某條規則欲交叉測試的參數數值列表（逗號分隔），進行深度敏感度測試。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {sweepData && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomGridInputs({});
                          handleRunSweepOne(selectedRuleId, true);
                        }}
                        disabled={loadingSweep}
                        className="rounded-full border border-zinc-200 bg-white px-3 py-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                      >
                        重設動態預設網格
                      </button>
                    )}
                    <button
                      onClick={() => handleRunSweepOne()}
                      disabled={loadingSweep}
                      className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-2 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>{loadingSweep ? "掃描計算中..." : "立即掃描多組參數"}</span>
                    </button>
                  </div>
                </div>

                {sweepData && (
                  <div className="grid grid-cols-1 gap-2 border-t border-zinc-200/70 pt-2.5 md:grid-cols-3">
                    {sweepData.available_rules && sweepData.available_rules.length > 0 && (
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-zinc-500">
                          掃描目標規則
                        </label>
                        <select
                          value={selectedRuleId}
                          onChange={(e) => {
                            const nextRid = e.target.value;
                            setSelectedRuleId(nextRid);
                            setCustomGridInputs({});
                            handleRunSweepOne(nextRid, true);
                          }}
                          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] text-zinc-800"
                        >
                          {sweepData.available_rules.map((r) => (
                            <option key={r.rule_id} value={r.rule_id}>
                              {getRuleStyle(r.rule_id).label} ({r.rule_id})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    {Object.entries(customGridInputs).map(([paramKey, rawVal]) => (
                      <div key={paramKey}>
                        <label className="mb-1 block text-[10px] font-semibold text-zinc-500">
                          {paramKey}（逗號分隔）
                        </label>
                        <input
                          value={rawVal}
                          onChange={(e) =>
                            setCustomGridInputs((prev) => ({ ...prev, [paramKey]: e.target.value }))
                          }
                          placeholder="例如 2, 5, 10, 15, 20"
                          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 focus:border-indigo-400 focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {sweepData && (
                <>
                  {sweepData.gt_count === 0 && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-[11px] text-rose-800">
                      <span>
                        尚未找到對應規則 <strong className="font-mono">{sweepData.rule_id}</strong> 的 GT 標註：請先至「真實標註 (GT)」切換成該規則並標註後再掃描。
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3">
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700">
                        <Zap className="h-3.5 w-3.5" /> 網格 PR 包絡面積 / 預估省時
                      </div>
                      <div className="mt-1 font-mono text-lg font-extrabold text-indigo-900">
                        {((sweepData.ap || 0) * 100).toFixed(1)}% Grid-AUC
                      </div>
                      <div className="font-mono text-[10px] text-indigo-700/80">
                        {sweepData.speedup_vs_yolo}x ({sweepData.combo_count} 組 {(sweepData.total_sweep_ms / 1000).toFixed(2)}s ·{" "}
                        {sweepData.yolo_timing_source === "measured_infer_ms" ? "依實測純 YOLO" : "依總耗時推估"})
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 bg-white p-3">
                      <div className="text-[11px] font-medium text-zinc-500">單次整批重算耗時</div>
                      <div className="mt-1 font-mono text-lg font-bold text-zinc-900">
                        {sweepData.avg_recompute_ms} ms
                      </div>
                      <div className="text-[10px] text-zinc-400">共 {sweepData.total_frames} 幀快取</div>
                    </div>
                    <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3">
                      <div className="text-[11px] font-semibold text-emerald-700">最佳組合 F1</div>
                      <div className="mt-1 font-mono text-lg font-bold text-emerald-900">
                        {(sweepData.best.f1 * 100).toFixed(1)}%
                      </div>
                      <div className="font-mono text-[10px] text-emerald-700">
                        P {(sweepData.best.precision * 100).toFixed(0)}% · R {(sweepData.best.recall * 100).toFixed(0)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-zinc-200 bg-white p-3">
                      <div className="text-[11px] font-medium text-zinc-500">最佳推薦參數</div>
                      <div className="mt-1 truncate font-mono text-[11px] font-semibold text-zinc-800">
                        {Object.entries(sweepData.best.params)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(", ")}
                      </div>
                      <button
                        onClick={() => handleApply(sweepData.rule_id, sweepData.best)}
                        disabled={applying}
                        className="mt-1.5 rounded-full bg-zinc-900 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-zinc-800"
                      >
                        {applying ? "套用中..." : "套用最佳組合並重算"}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-12 gap-4">
                    <div className="col-span-5 rounded-xl border border-zinc-200 bg-white p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-bold text-zinc-800">Precision-Recall 分佈圖</span>
                        <span className="text-[10px] text-zinc-400">點圓點可選取組合</span>
                      </div>
                      {renderPrSvg([
                        {
                          ruleId: sweepData.rule_id,
                          results: sweepData.results,
                          best: sweepData.best,
                        },
                      ])}
                    </div>

                    <div className="col-span-7 flex max-h-64 flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white">
                      <div className="border-b border-zinc-100 bg-zinc-50 px-3 py-2 font-bold text-zinc-800">
                        全部測試組合 ({sweepData.combo_count})
                      </div>
                      <div className="flex-1 overflow-y-auto">
                        <table className="w-full text-left font-mono text-[11px]">
                          <thead className="sticky top-0 bg-zinc-50 text-zinc-500">
                            <tr>
                              <th className="px-2.5 py-1.5">參數</th>
                              <th className="px-2 py-1.5">警報</th>
                              <th className="px-2 py-1.5">P</th>
                              <th className="px-2 py-1.5">R</th>
                              <th className="px-2 py-1.5">F1</th>
                              <th className="px-2 py-1.5">動作</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {sweepData.results.map((pt, i) => {
                              const isSel = i === selectedIdx;
                              return (
                                <tr
                                  key={i}
                                  onClick={() => setSelectedIdx(i)}
                                  className={`cursor-pointer ${isSel ? "bg-indigo-50/70" : "hover:bg-zinc-50"}`}
                                >
                                  <td className="px-2.5 py-1.5 text-zinc-800">
                                    {Object.entries(pt.params)
                                      .map(([k, v]) => `${k}=${v}`)
                                      .join(", ")}
                                  </td>
                                  <td className="px-2 py-1.5">{pt.total_alerts}</td>
                                  <td className="px-2 py-1.5">{(pt.precision * 100).toFixed(0)}%</td>
                                  <td className="px-2 py-1.5">{(pt.recall * 100).toFixed(0)}%</td>
                                  <td className="px-2 py-1.5 font-bold text-indigo-700">
                                    {(pt.f1 * 100).toFixed(1)}%
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleApply(sweepData.rule_id, pt);
                                      }}
                                      disabled={applying}
                                      className="inline-flex items-center gap-0.5 rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-sans font-semibold text-white hover:bg-indigo-600"
                                    >
                                      <Check className="h-2.5 w-2.5" /> 套用
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}

          {activeTab === "benchmark" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
                <div>
                  <div className="font-bold text-zinc-900">跳幀倍率（1x / 2x / 3x / 5x）速度與召回率取捨表</div>
                  <p className="mt-0.5 text-[11px] text-zinc-500">
                    以目前批次快取模擬不同跳幀間隔下的推論呼叫次數、預估吞吐 FPS 與事件召回率變化。
                  </p>
                </div>
                <button
                  onClick={handleRunBench}
                  disabled={loadingBench}
                  className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-2 font-semibold text-white shadow-xs transition hover:bg-zinc-800 disabled:opacity-50"
                >
                  <Gauge className="h-3.5 w-3.5" />
                  <span>{loadingBench ? "分析中..." : "執行效能基準分析"}</span>
                </button>
              </div>

              {benchData && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2 text-[11px] text-zinc-600">
                    <span>
                      基準來源：<strong className="text-zinc-900">source_stride = {benchData.source_stride ?? 1}x</strong> ·
                      計時依據：
                      <strong className="text-indigo-700">
                        {benchData.yolo_timing_source === "measured_infer_ms"
                          ? "實測純 YOLO 推論耗時（已排除暫停與調速延遲）"
                          : "舊版批次總耗時推估（含影像解碼與等待時間）"}
                      </strong>
                    </span>
                    <span className="font-mono text-[10px] text-zinc-500">
                      imgsz={benchData.imgsz} · {benchData.total_frames} 幀
                    </span>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
                    <table className="w-full text-left font-mono text-xs">
                      <thead className="border-b border-zinc-100 bg-zinc-50 text-[11px] text-zinc-500">
                        <tr>
                          <th className="px-3.5 py-2.5">跳幀倍率</th>
                          <th className="px-3.5 py-2.5">性質標註</th>
                          <th className="px-3.5 py-2.5">推論次數</th>
                          <th className="px-3.5 py-2.5">有效吞吐 FPS</th>
                          <th className="px-3.5 py-2.5">邏輯重算耗時</th>
                          <th className="px-3.5 py-2.5">事件數</th>
                          <th className="px-3.5 py-2.5">召回保留率</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {benchData.rows.map((row) => {
                          const modeLabel =
                            row.data_mode === "measured"
                              ? { text: "實測", cls: "bg-emerald-500/15 text-emerald-800" }
                              : row.data_mode === "simulated_downsample"
                              ? { text: "降採樣模擬", cls: "bg-indigo-500/10 text-indigo-700" }
                              : row.data_mode === "invalid_upsample"
                              ? { text: "不可回推", cls: "bg-zinc-200 text-zinc-600" }
                              : { text: "推估", cls: "bg-amber-500/10 text-amber-800" };
                          return (
                            <tr key={row.frame_stride} className="hover:bg-zinc-50" title={row.note || ""}>
                              <td className="px-3.5 py-2.5 font-bold text-zinc-900">
                                {row.frame_stride}x（每 {row.frame_stride} 幀 1 次）
                              </td>
                              <td className="px-3.5 py-2.5 font-sans">
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${modeLabel.cls}`}>
                                  {modeLabel.text}
                                </span>
                              </td>
                              <td className="px-3.5 py-2.5">
                                {row.data_mode === "invalid_upsample" ? "--" : row.yolo_calls}
                              </td>
                              <td className="px-3.5 py-2.5 font-semibold text-indigo-700">
                                {row.estimated_fps != null ? `${row.estimated_fps} FPS` : "--"}
                              </td>
                              <td className="px-3.5 py-2.5">
                                {row.data_mode === "invalid_upsample" ? "--" : `${row.recompute_ms} ms`}
                              </td>
                              <td className="px-3.5 py-2.5">
                                {row.total_alerts != null ? row.total_alerts : "--"}
                              </td>
                              <td className="px-3.5 py-2.5">
                                {row.recall != null ? (
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                      row.recall >= 0.9
                                        ? "bg-emerald-500/10 text-emerald-700"
                                        : "bg-amber-500/10 text-amber-800"
                                    }`}
                                  >
                                    {(row.recall * 100).toFixed(1)}%
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-zinc-400">快取較疏</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
