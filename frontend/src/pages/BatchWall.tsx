import React, { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Download, Filter, Play, RefreshCw } from "lucide-react";
import { api } from "../api/client";
import { RunRecord, VideoRecord } from "../types";

interface BatchWallProps {
  selectedRunId: string | null;
  onSelectRunId: (id: string) => void;
  onOpenReview: (runId: string, videoId: string) => void;
}

export const BatchWall: React.FC<BatchWallProps> = ({
  selectedRunId,
  onSelectRunId,
  onOpenReview,
}) => {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [recomputing, setRecomputing] = useState(false);
  const [message, setMessage] = useState("");

  const loadRuns = async () => {
    const res = await api.listRuns();
    setRuns(res.runs);
    if (!selectedRunId && res.runs.length > 0) {
      onSelectRunId(res.runs[0].id);
    }
  };

  const loadVideos = async (runId: string, filterAlerts: boolean) => {
    const res = await api.listRunVideos(runId, filterAlerts);
    setVideos(res.videos);
  };

  useEffect(() => {
    loadRuns();
  }, []);

  useEffect(() => {
    if (selectedRunId) {
      loadVideos(selectedRunId, onlyAlerts);
    }
  }, [selectedRunId, onlyAlerts]);

  const handleRecompute = async () => {
    if (!selectedRunId) return;
    setRecomputing(true);
    setMessage("");
    try {
      const res = await api.recomputeRun(selectedRunId);
      setMessage(`已免重跑 YOLO 完成邏輯重算！最新異常事件總數：${res.total_alerts}`);
      await loadVideos(selectedRunId, onlyAlerts);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    } finally {
      setRecomputing(false);
    }
  };

  return (
    <div className="flex h-full flex-col gap-3 bg-slate-50 p-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-slate-700">選擇執行批次：</span>
          <select
            value={selectedRunId || ""}
            onChange={(e) => onSelectRunId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.started_at.slice(0, 19).replace("T", " ")} · {r.mode} · {r.status}
              </option>
            ))}
          </select>

          <button
            onClick={() => setOnlyAlerts((v) => !v)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              onlyAlerts
                ? "border-rose-300 bg-rose-50 text-rose-700"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            {onlyAlerts ? "僅顯示異常影片中" : "只看異常影片"}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleRecompute}
            disabled={!selectedRunId || recomputing}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${recomputing ? "animate-spin" : ""}`} />
            {recomputing ? "快取重算中..." : "改邏輯免重跑重算"}
          </button>

          {selectedRunId && (
            <a
              href={api.exportRunCsvUrl(selectedRunId)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> 匯出事件 CSV
            </a>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-medium text-blue-800">
          {message}
        </div>
      )}

      {/* Video Grid */}
      <div className="flex-1 overflow-y-auto">
        {videos.length === 0 ? (
          <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white text-sm text-slate-500">
            {onlyAlerts ? "此批次沒有異常觸發影片" : "此批次尚無影片紀錄"}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {videos.map((v) => {
              const hasAlert = v.alert_count > 0;
              return (
                <div
                  key={v.id}
                  onClick={() => selectedRunId && onOpenReview(selectedRunId, v.id)}
                  className={`group cursor-pointer overflow-hidden rounded-xl border bg-white shadow-sm transition hover:shadow-md ${
                    hasAlert
                      ? "border-rose-300 hover:border-rose-400"
                      : "border-slate-200 hover:border-blue-400"
                  }`}
                >
                  <div className="relative aspect-video bg-slate-900">
                    <img
                      src={api.videoThumbnailUrl(v.id)}
                      alt={v.filename}
                      className="h-full w-full object-cover opacity-95 transition group-hover:opacity-100"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = "none";
                      }}
                    />
                    <div className="absolute right-2 top-2">
                      {hasAlert ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow">
                          <AlertCircle className="h-3 w-3" /> ALERT {v.alert_count}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow">
                          <CheckCircle2 className="h-3 w-3" /> PASS
                        </span>
                      )}
                    </div>
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-900/35 opacity-0 transition group-hover:opacity-100">
                      <span className="flex items-center gap-1 rounded-full bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow">
                        <Play className="h-3.5 w-3.5" /> 連續檢閱
                      </span>
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="truncate text-sm font-semibold text-slate-800">{v.filename}</div>
                    <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                      <span>{v.total_frames} 幀 · {v.fps.toFixed(1)} FPS</span>
                      <span>{v.status}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
