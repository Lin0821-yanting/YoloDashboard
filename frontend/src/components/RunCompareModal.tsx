import React, { useState } from "react";
import { ArrowRightLeft, Play, X } from "lucide-react";
import { api } from "../api/client";
import { CompareRunsResult, RunRecord } from "../types";

interface RunCompareModalProps {
  runs: RunRecord[];
  defaultRunA: string;
  defaultRunB?: string;
  onClose: () => void;
  onJumpToVideo: (runId: string, videoId: string) => void;
}

export const RunCompareModal: React.FC<RunCompareModalProps> = ({
  runs,
  defaultRunA,
  defaultRunB,
  onClose,
  onJumpToVideo,
}) => {
  const [runA, setRunA] = useState(defaultRunA || runs[0]?.id || "");
  const [runB, setRunB] = useState(
    defaultRunB || runs.find((r) => r.id !== (defaultRunA || runs[0]?.id))?.id || defaultRunA || ""
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CompareRunsResult | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const handleCompare = async () => {
    if (!runA || !runB) return;
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await api.compareRuns(runA, runB);
      setResult(res);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs">
      <div className="studio-panel flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="h-4 w-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-zinc-900">雙批次設定與結果對比 (Run A vs Run B)</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 p-3">
            <div className="flex flex-1 items-center gap-2">
              <span className="font-bold text-zinc-700">基準 Run A</span>
              <select
                value={runA}
                onChange={(e) => setRunA(e.target.value)}
                className="flex-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-mono text-[11px]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    #{r.id.slice(0, 6)} · {r.started_at.slice(0, 19).replace("T", " ")} · {r.mode} · {r.status}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-1 items-center gap-2">
              <span className="font-bold text-indigo-700">對照 Run B</span>
              <select
                value={runB}
                onChange={(e) => setRunB(e.target.value)}
                className="flex-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-mono text-[11px]"
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    #{r.id.slice(0, 6)} · {r.started_at.slice(0, 19).replace("T", " ")} · {r.mode} · {r.status}
                  </option>
                ))}
              </select>
            </div>
            <button
              onClick={handleCompare}
              disabled={loading || !runA || !runB}
              className="rounded-full bg-zinc-900 px-4 py-1.5 font-semibold text-white hover:bg-zinc-800 disabled:opacity-45"
            >
              {loading ? "比對中..." : "比對差異"}
            </button>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
              {errorMsg}
            </div>
          )}

          {result && (
            <>
              {/* Config Snapshot + Metrics Side-by-Side */}
              <div className="grid grid-cols-2 gap-3">
                {[
                  { title: "Run A", run: result.run_a, ev: result.eval_a },
                  { title: "Run B", run: result.run_b, ev: result.eval_b },
                ].map((side) => (
                  <div key={side.title} className="rounded-xl border border-zinc-200 bg-white p-3.5">
                    <div className="flex items-center justify-between font-bold text-zinc-900">
                      <span>{side.title}</span>
                      <span className="font-mono text-[11px] text-indigo-700">
                        警報 {side.ev.pred_count} · F1 {(side.ev.f1 * 100).toFixed(1)}%
                      </span>
                    </div>
                    <div className="mt-1.5 font-mono text-[10px] text-zinc-500">
                      imgsz={side.run.config_snapshot?.imgsz ?? "-"} · stride=
                      {side.run.config_snapshot?.frame_stride ?? "-"} · model=
                      {side.run.config_snapshot?.model_path?.split(/[\\/]/).pop() || "-"}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(side.run.config_snapshot?.rules || [])
                        .filter((r) => r.enabled)
                        .map((r) => (
                          <span
                            key={r.rule_id}
                            className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 font-mono text-[10px] text-zinc-700"
                          >
                            {r.rule_id}: {JSON.stringify(r.params)}
                          </span>
                        ))}
                    </div>
                  </div>
                ))}
              </div>

              {/* Per-Video Delta Table */}
              <div className="overflow-hidden rounded-xl border border-zinc-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-zinc-100 bg-zinc-50 text-[11px] text-zinc-500">
                    <tr>
                      <th className="px-3.5 py-2">影片檔名</th>
                      <th className="px-3 py-2 text-center">Run A 警報</th>
                      <th className="px-3 py-2 text-center">Run B 警報</th>
                      <th className="px-3 py-2 text-center">差異 (B-A)</th>
                      <th className="px-3 py-2 text-right">檢閱</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {result.video_diffs.map((vd) => (
                      <tr key={vd.filename} className="hover:bg-zinc-50">
                        <td className="px-3.5 py-2 font-medium text-zinc-900">{vd.filename}</td>
                        <td className="px-3 py-2 text-center font-mono">{vd.alerts_a}</td>
                        <td className="px-3 py-2 text-center font-mono">{vd.alerts_b}</td>
                        <td className="px-3 py-2 text-center font-mono font-bold">
                          <span
                            className={
                              vd.delta > 0
                                ? "text-rose-600"
                                : vd.delta < 0
                                ? "text-emerald-600"
                                : "text-zinc-400"
                            }
                          >
                            {vd.delta > 0 ? `+${vd.delta}` : vd.delta}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {vd.video_id_b && (
                            <button
                              onClick={() => {
                                onJumpToVideo(result.run_b.id, vd.video_id_b!);
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100"
                            >
                              <Play className="h-2.5 w-2.5" /> 查看
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
