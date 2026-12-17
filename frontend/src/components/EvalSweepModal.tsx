import React, { useState } from "react";
import { Activity, Check, Gauge, Play, Sparkles, X, Zap } from "lucide-react";
import { api } from "../api/client";
import { StrideBenchmarkResult, SweepPoint, SweepResult } from "../types";

interface EvalSweepModalProps {
  runId: string;
  onClose: () => void;
  onApplyParams: (ruleId: string, params: Record<string, unknown>) => Promise<void>;
}

export const EvalSweepModal: React.FC<EvalSweepModalProps> = ({
  runId,
  onClose,
  onApplyParams,
}) => {
  const [activeTab, setActiveTab] = useState<"sweep" | "benchmark">("sweep");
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

  const handleRunSweep = async (overrideRuleId?: string, ignoreCustom = false) => {
    setLoadingSweep(true);
    setErrorMsg("");
    try {
      const targetRule = overrideRuleId !== undefined ? overrideRuleId : selectedRuleId;
      const customGrid = ignoreCustom ? undefined : parseCustomGrid();
      const res = await api.sweepRun(runId, {
        rule_id: targetRule || undefined,
        param_grid: customGrid,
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

  const handleApply = async (pt: SweepPoint) => {
    if (!sweepData) return;
    setApplying(true);
    try {
      await onApplyParams(sweepData.rule_id, pt.params);
      onClose();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(false);
    }
  };

  const W = 420;
  const H = 240;
  const PAD = 34;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs">
      <div className="studio-panel flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-zinc-900">參數掃描 PR 曲線與效能基準分析</h2>
            <div className="inline-flex rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5 text-xs">
              <button
                onClick={() => setActiveTab("sweep")}
                className={`rounded-full px-3 py-1 font-semibold transition ${
                  activeTab === "sweep" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                }`}
              >
                參數掃描 & PR 曲線
              </button>
              <button
                onClick={() => setActiveTab("benchmark")}
                className={`rounded-full px-3 py-1 font-semibold transition ${
                  activeTab === "benchmark" ? "bg-white text-zinc-900 shadow-xs" : "text-zinc-500"
                }`}
              >
                跳幀速度 vs 召回基準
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-rose-700">
              {errorMsg}
            </div>
          )}

          {activeTab === "sweep" ? (
            <>
              <div className="space-y-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-zinc-900">快取多組參數掃描（免重跑 YOLO）</div>
                    <p className="mt-0.5 text-[11px] text-zinc-500">
                      依據目前專案參數自動產生動態掃描網格（支援自訂數值與切換規則），計算 Precision / Recall / F1 與加速倍率。
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {sweepData && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomGridInputs({});
                          handleRunSweep(selectedRuleId, true);
                        }}
                        disabled={loadingSweep}
                        className="rounded-full border border-zinc-200 bg-white px-3 py-2 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50"
                      >
                        重設動態預設網格
                      </button>
                    )}
                    <button
                      onClick={() => handleRunSweep()}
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
                            handleRunSweep(nextRid, true);
                          }}
                          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-[11px] text-zinc-800"
                        >
                          {sweepData.available_rules.map((r) => (
                            <option key={r.rule_id} value={r.rule_id}>
                              {r.rule_id}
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
                  {typeof sweepData.conf_threshold === "number" && sweepData.conf_threshold >= 0.45 && (
                    <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2 text-[11px] text-amber-900">
                      <span>
                        提示：本批次推論的 YOLO 門檻為{" "}
                        <strong className="font-mono">conf_threshold = {sweepData.conf_threshold}</strong>
                        ，快取中已不包含低於此分數的框；因此系統已自動從{" "}
                        <strong className="font-mono">{sweepData.conf_threshold}</strong> 往上掃描至{" "}
                        <strong className="font-mono">0.92</strong>。
                      </span>
                    </div>
                  )}

                  {sweepData.gt_count === 0 && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-[11px] text-rose-800">
                      <span>
                        尚未找到對應規則 <strong className="font-mono">{sweepData.rule_id}</strong> 的 GT 標註（目前多規則 GT 已獨立計算）：請先至「真實標註 (GT)」切換成該規則並標註後再掃描。
                      </span>
                    </div>
                  )}

                  {sweepData.gt_count > 0 &&
                    new Set(sweepData.results.map((r) => `${r.recall.toFixed(3)}:${r.precision.toFixed(3)}`)).size <= 1 && (
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/60 px-3.5 py-2 text-[11px] text-indigo-900">
                      <span>
                        目前網格內各組參數產出的 (Precision, Recall) 完全重疊，可於上方輸入框加大或縮小數值範圍後再點擊「立即掃描多組參數」。
                      </span>
                    </div>
                  )}
                  {/* Speedup + Metrics Hero Cards */}
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3">
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-indigo-700">
                        <Zap className="h-3.5 w-3.5" /> 快取重算加速倍率
                      </div>
                      <div className="mt-1 font-mono text-lg font-extrabold text-indigo-900">
                        {sweepData.speedup_vs_yolo}x 快
                      </div>
                      <div className="font-mono text-[10px] text-indigo-700/80">
                        {sweepData.combo_count} 組共 {(sweepData.total_sweep_ms / 1000).toFixed(2)}s vs YOLO 預估 {(sweepData.estimated_yolo_sweep_ms / 1000).toFixed(1)}s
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
                        onClick={() => handleApply(sweepData.best)}
                        disabled={applying}
                        className="mt-1.5 rounded-full bg-zinc-900 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-zinc-800"
                      >
                        {applying ? "套用中..." : "套用最佳組合並重算"}
                      </button>
                    </div>
                  </div>

                  {/* SVG PR Curve + Interactive Results Table */}
                  <div className="grid grid-cols-12 gap-4">
                    <div className="col-span-5 rounded-xl border border-zinc-200 bg-white p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-bold text-zinc-800">Precision-Recall 分佈圖</span>
                        <span className="text-[10px] text-zinc-400">點圓點可選取組合</span>
                      </div>
                      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-lg bg-zinc-50/80">
                        {/* Grid */}
                        {[0.25, 0.5, 0.75, 1.0].map((v) => {
                          const x = PAD + v * (W - 2 * PAD);
                          const y = H - PAD - v * (H - 2 * PAD);
                          return (
                            <g key={v}>
                              <line x1={PAD} y1={y} x2={W - PAD} y2={y} stroke="#e4e4e7" strokeDasharray="3 3" />
                              <line x1={x} y1={PAD} x2={x} y2={H - PAD} stroke="#e4e4e7" strokeDasharray="3 3" />
                            </g>
                          );
                        })}
                        {/* Axes */}
                        <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#71717a" strokeWidth="1.2" />
                        <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#71717a" strokeWidth="1.2" />
                        <text x={W / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="#52525b">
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
                        {/* Sorted PR Curve Line + Points */}
                        {(() => {
                          const uniqueMap = new Map<string, { recall: number; precision: number; indices: number[] }>();
                          sweepData.results.forEach((pt, idx) => {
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
                            <>
                              {clusters.length > 1 && (
                                <polyline
                                  fill="none"
                                  stroke="#818cf8"
                                  strokeWidth="1.75"
                                  strokeDasharray="4 2"
                                  points={polyPts}
                                />
                              )}
                              {clusters.map((cluster, ci) => {
                                const cx = PAD + cluster.recall * (W - 2 * PAD);
                                const cy = H - PAD - cluster.precision * (H - 2 * PAD);
                                const hasBest = cluster.indices.some(
                                  (idx) =>
                                    JSON.stringify(sweepData.results[idx].params) ===
                                    JSON.stringify(sweepData.best.params)
                                );
                                const hasSel = cluster.indices.includes(selectedIdx);
                                const firstIdx = cluster.indices[0];
                                const labelSummaries = cluster.indices
                                  .slice(0, 5)
                                  .map((idx) =>
                                    Object.entries(sweepData.results[idx].params)
                                      .map(([k, v]) => `${k}=${v}`)
                                      .join(", ")
                                  )
                                  .join("\n");
                                return (
                                  <g
                                    key={ci}
                                    className="cursor-pointer"
                                    onClick={() => setSelectedIdx(firstIdx)}
                                  >
                                    <circle
                                      cx={cx}
                                      cy={cy}
                                      r={hasBest ? 7 : hasSel ? 6 : 4.5}
                                      fill={hasBest ? "#10b981" : hasSel ? "#4f46e5" : "#6366f1"}
                                      fillOpacity={0.9}
                                      stroke="#ffffff"
                                      strokeWidth={1.5}
                                    >
                                      <title>
                                        {`P:${(cluster.precision * 100).toFixed(1)}% R:${(
                                          cluster.recall * 100
                                        ).toFixed(1)}% (${cluster.indices.length} 組)\n${labelSummaries}`}
                                      </title>
                                    </circle>
                                    {cluster.indices.length > 1 && (
                                      <text
                                        x={cx + 8}
                                        y={cy - 6}
                                        fontSize="9"
                                        fontWeight="600"
                                        fill="#4338ca"
                                      >
                                        ×{cluster.indices.length}
                                      </text>
                                    )}
                                  </g>
                                );
                              })}
                            </>
                          );
                        })()}
                      </svg>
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
                                        handleApply(pt);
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
          ) : (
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
                <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-zinc-100 bg-zinc-50 text-[11px] text-zinc-500">
                      <tr>
                        <th className="px-4 py-2.5">跳幀倍率</th>
                        <th className="px-4 py-2.5">YOLO 推論次數</th>
                        <th className="px-4 py-2.5">預估有效 FPS</th>
                        <th className="px-4 py-2.5">邏輯重算耗時</th>
                        <th className="px-4 py-2.5">觸發警報數</th>
                        <th className="px-4 py-2.5">召回保留率</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {benchData.rows.map((row) => (
                        <tr key={row.frame_stride} className="hover:bg-zinc-50">
                          <td className="px-4 py-2.5 font-bold text-zinc-900">每 {row.frame_stride} 幀辨識 1 次</td>
                          <td className="px-4 py-2.5">{row.yolo_calls}</td>
                          <td className="px-4 py-2.5 font-semibold text-indigo-700">{row.estimated_fps} FPS</td>
                          <td className="px-4 py-2.5">{row.recompute_ms} ms</td>
                          <td className="px-4 py-2.5">{row.total_alerts}</td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                row.recall >= 0.9
                                  ? "bg-emerald-500/10 text-emerald-700"
                                  : "bg-amber-500/10 text-amber-800"
                              }`}
                            >
                              {(row.recall * 100).toFixed(1)}%
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
