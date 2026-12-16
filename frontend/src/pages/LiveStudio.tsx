import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Film,
  LayoutGrid,
  Pause,
  Pentagon,
  Play,
  RefreshCw,
  Slash,
  Square,
} from "lucide-react";
import { api, createLiveSocket } from "../api/client";
import { CanvasOverlay } from "../components/CanvasOverlay";
import { LiveFramePayload, OverlayItem, Project, RoiItem } from "../types";

interface LiveStudioProps {
  runId: string | null;
  project: Project | null;
  onRefreshProjects: () => Promise<void>;
  onGoBatchWall: (runId: string) => void;
  onOpenReview?: (runId: string, videoId?: string) => void;
}

export const LiveStudio: React.FC<LiveStudioProps> = ({
  runId,
  project,
  onRefreshProjects,
  onGoBatchWall,
  onOpenReview,
}) => {
  const [frameData, setFrameData] = useState<LiveFramePayload | null>(null);
  const [runStatus, setRunStatus] = useState<string>("idle");
  const [wsError, setWsError] = useState<string>("");
  const [optimisticPaused, setOptimisticPaused] = useState<boolean | null>(null);
  const [pendingTip, setPendingTip] = useState<string>("");

  const [showBoxes, setShowBoxes] = useState(true);
  const [showRois, setShowRois] = useState(true);
  const [showRuleOverlays, setShowRuleOverlays] = useState(true);
  const [drawMode, setDrawMode] = useState<"none" | "polygon" | "line">("none");
  const [roiNameInput, setRoiNameInput] = useState("zone_a");
  const [paramDrafts, setParamDrafts] = useState<Record<string, Record<string, string>>>({});

  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!runId) return;
    setWsError("");
    setOptimisticPaused(null);
    setPendingTip("");
    setRunStatus("connecting");
    const ws = createLiveSocket(runId);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg: LiveFramePayload = JSON.parse(ev.data);
        if (msg.type === "frame") {
          setFrameData(msg);
          setOptimisticPaused(null);
          setPendingTip("");
          setRunStatus(msg.paused ? "paused" : "running");
        } else if (msg.type === "run_status") {
          setOptimisticPaused(null);
          setPendingTip("");
          setRunStatus(msg.status || "completed");
        } else if (msg.type === "error") {
          setWsError(msg.message || "執行錯誤");
          setPendingTip("");
          setRunStatus("failed");
        }
      } catch {
        // ignore malformed payload
      }
    };

    ws.onerror = () => {
      setWsError("WebSocket 連線中斷或任務已結束");
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [runId]);

  const isFinished = runStatus === "completed" || runStatus === "stopped" || runStatus === "failed";
  const isPaused = optimisticPaused ?? Boolean(frameData?.paused);

  const sendCmd = async (cmd: Record<string, unknown>) => {
    const act = String(cmd.action || "");
    if (isFinished && ["pause", "resume", "step", "stop"].includes(act)) {
      return;
    }
    if (act === "pause") {
      setOptimisticPaused(true);
      setPendingTip("已送出暫停指令（等待目前這幀推論完成後停駐）...");
    } else if (act === "resume") {
      setOptimisticPaused(false);
      setPendingTip("已恢復即時推論...");
    } else if (act === "step") {
      setOptimisticPaused(true);
      setPendingTip(Number(cmd.delta) < 0 ? "切換至上一幀..." : "推論下一幀中...");
    } else if (act === "stop") {
      setPendingTip("正在停止本次執行...");
    }

    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify(cmd));
      } else if (runId) {
        await api.controlRun(runId, cmd as { action: string });
      }
    } catch (e) {
      setPendingTip("");
      setWsError(e instanceof Error ? e.message : String(e));
    }
  };

  const mergedOverlays: OverlayItem[] = useMemo(() => {
    if (!frameData?.rule_results) return [];
    return frameData.rule_results.flatMap((r) => r.overlays || []);
  }, [frameData]);

  const handleFinishDraw = async (points: [number, number][]) => {
    if (!project) return;
    const newRoi: RoiItem = {
      id: roiNameInput.trim() || `roi_${(project.rois?.length || 0) + 1}`,
      name: roiNameInput.trim() || `roi_${(project.rois?.length || 0) + 1}`,
      type: drawMode === "line" ? "line" : "polygon",
      points,
      color: drawMode === "line" ? "#f59e0b" : "#a855f7",
    };
    const nextRois = [...(project.rois || []).filter((r) => r.name !== newRoi.name), newRoi];
    setDrawMode("none");
    await api.updateProject(project.id, { rois: nextRois });
    await onRefreshProjects();
  };

  if (!runId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-slate-50 text-slate-500">
        <Activity className="h-10 w-10 text-slate-400" />
        <p className="text-sm">尚未啟動即時辨識任務，請先在「專案與來源」頁面點擊「開始即時辨識」。</p>
      </div>
    );
  }

  const level = frameData?.level || "ok";
  const levelStyle =
    level === "alert"
      ? "border-rose-200 bg-rose-50 text-rose-700"
      : level === "warn"
      ? "border-amber-200 bg-amber-50 text-amber-700"
      : "border-emerald-200 bg-emerald-50 text-emerald-700";

  return (
    <div className="grid h-full grid-cols-12 gap-3 bg-slate-50 p-3">
      {/* Left: Video Canvas + Controls */}
      <div className="col-span-8 flex flex-col gap-2 overflow-hidden">
        {/* Top toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs shadow-sm">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-slate-800">
              {frameData?.filename || "等待影格中..."}
            </span>
            {frameData?.video_total && frameData.video_total > 1 && (
              <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                影片 {frameData.video_index}/{frameData.video_total}
              </span>
            )}
            <span className="text-slate-500">
              Frame {frameData?.frame_idx ?? 0}
              {frameData?.total_frames ? ` / ${frameData.total_frames}` : ""} ·{" "}
              {frameData?.actual_fps ?? "-"} FPS
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowBoxes((v) => !v)}
              className={`flex items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                showBoxes
                  ? "border-blue-200 bg-blue-50 text-blue-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              <Eye className="h-3.5 w-3.5" /> 偵測框
            </button>
            <button
              onClick={() => setShowRois((v) => !v)}
              className={`rounded-md border px-2 py-1 font-medium ${
                showRois
                  ? "border-violet-200 bg-violet-50 text-violet-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              ROI
            </button>
            <button
              onClick={() => setShowRuleOverlays((v) => !v)}
              className={`rounded-md border px-2 py-1 font-medium ${
                showRuleOverlays
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-slate-200 bg-slate-50 text-slate-500"
              }`}
            >
              規則標註
            </button>

            <div className="mx-1 h-4 w-px bg-slate-200" />
            <input
              value={roiNameInput}
              onChange={(e) => setRoiNameInput(e.target.value)}
              placeholder="ROI名稱"
              className="w-20 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs text-slate-800"
            />
            <button
              onClick={() => setDrawMode(drawMode === "polygon" ? "none" : "polygon")}
              className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                drawMode === "polygon"
                  ? "bg-blue-600 text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
              title="點擊畫出多邊形頂點，雙擊完成"
            >
              <Pentagon className="h-3.5 w-3.5" /> 畫區域
            </button>
            <button
              onClick={() => setDrawMode(drawMode === "line" ? "none" : "line")}
              className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
                drawMode === "line"
                  ? "bg-amber-500 text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
              title="點擊兩點畫出越線線段"
            >
              <Slash className="h-3.5 w-3.5" /> 畫越線
            </button>
          </div>
        </div>

        {drawMode !== "none" && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs text-blue-800">
            {drawMode === "polygon"
              ? `繪製 ROI 多邊形 [${roiNameInput}]：請在下方影像點擊頂點，雙擊左鍵完成繪製。`
              : `繪製越線 [${roiNameInput}]：請在下方影像依序點擊起點與終點（2 點自動完成）。`}
          </div>
        )}

        {wsError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {wsError}
          </div>
        )}

        {isFinished && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>
                本次任務已{runStatus === "stopped" ? "手動停止" : runStatus === "failed" ? "異常結束" : "全數辨識完成"}，結果與警報區間已寫入本機資料庫。
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onOpenReview && (
                <button
                  onClick={() => onOpenReview(runId, frameData?.video_id)}
                  className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-700"
                >
                  <Film className="h-3.5 w-3.5" /> 前往連續檢閱器確認事件
                </button>
              )}
              <button
                onClick={() => onGoBatchWall(runId)}
                className="flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-3 py-1 font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <LayoutGrid className="h-3.5 w-3.5" /> 批次結果牆
              </button>
            </div>
          </div>
        )}

        {!isFinished && pendingTip && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-800">
            {pendingTip}
          </div>
        )}

        {/* Video Frame + Canvas */}
        <div className="relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-900 shadow-sm">
          {frameData?.frame_jpeg_b64 ? (
            <div className="relative max-h-full max-w-full">
              <img
                src={`data:image/jpeg;base64,${frameData.frame_jpeg_b64}`}
                alt="Live YOLO Frame"
                className="block max-h-[68vh] w-auto select-none object-contain"
              />
              <CanvasOverlay
                width={frameData.width || 1280}
                height={frameData.height || 720}
                detections={frameData.detections || []}
                overlays={mergedOverlays}
                rois={frameData.rois || project?.rois || []}
                showBoxes={showBoxes}
                showRois={showRois}
                showRuleOverlays={showRuleOverlays}
                drawMode={drawMode}
                onFinishDraw={handleFinishDraw}
              />
            </div>
          ) : (
            <div className="text-xs text-slate-300">正在載入模型與讀取影像串流...</div>
          )}
        </div>

        {/* Bottom Controls */}
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-sm">
          <div className="flex items-center gap-2">
            {isPaused ? (
              <button
                disabled={isFinished}
                onClick={() => sendCmd({ action: "resume" })}
                className="flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" /> 繼續
              </button>
            ) : (
              <button
                disabled={isFinished}
                onClick={() => sendCmd({ action: "pause" })}
                className="flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 font-medium text-white hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Pause className="h-3.5 w-3.5" /> 暫停
              </button>
            )}
            <button
              disabled={isFinished}
              onClick={() => sendCmd({ action: "step", delta: -1 })}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
              title="上一幀（自動暫停並回退已緩存的影格）"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> 上一幀
            </button>
            <button
              disabled={isFinished}
              onClick={() => sendCmd({ action: "step", delta: 1 })}
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
              title="下一幀（推論並推進 1 幀）"
            >
              下一幀 <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              disabled={isFinished}
              onClick={() => sendCmd({ action: "stop" })}
              className="flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 font-medium text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Square className="h-3.5 w-3.5" /> 停止
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1">
              <span className="text-slate-500">倍速:</span>
              {[0.25, 0.5, 1, 2].map((r) => (
                <button
                  key={r}
                  onClick={() => sendCmd({ action: "set_speed", rate: r })}
                  className={`rounded px-2 py-1 font-medium ${
                    (frameData?.speed_rate ?? 1) === r
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>

            <button
              onClick={() => onGoBatchWall(runId)}
              className="flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700"
            >
              <LayoutGrid className="h-3.5 w-3.5" /> 前往批次總覽牆
            </button>
          </div>
        </div>
      </div>

      {/* Right: Logic Inspector */}
      <div className="col-span-4 flex flex-col gap-3 overflow-hidden">
        {/* Status Banner */}
        <div className={`rounded-xl border px-4 py-3 shadow-sm ${levelStyle}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider">
              狀態：{level} ({runStatus})
            </span>
            <span className="text-xs font-medium">
              偵測框數：{frameData?.detections?.length ?? 0}
            </span>
          </div>
        </div>

        {/* Rule Results & Live Param Tuning */}
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 className="text-xs font-bold text-slate-800">即時邏輯判斷面板</h3>
            <button
              onClick={() => sendCmd({ action: "reload_rules" })}
              className="flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
            >
              <RefreshCw className="h-3 w-3" /> 熱重載 .py
            </button>
          </div>

          {(frameData?.rule_results || []).map((rr) => {
            const cfg = project?.rules?.find((r) => r.rule_id === rr.rule_id);
            const drafts = paramDrafts[rr.rule_id] || {};
            return (
              <div
                key={rr.rule_id}
                className={`rounded-lg border p-2.5 text-xs ${
                  rr.triggered
                    ? "border-rose-300 bg-rose-50/70"
                    : "border-slate-200 bg-slate-50/70"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">{rr.rule_name}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      rr.triggered
                        ? "bg-rose-600 text-white"
                        : rr.level === "warn"
                        ? "bg-amber-500 text-white"
                        : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {rr.triggered ? "TRIGGERED" : rr.level.toUpperCase()}
                  </span>
                </div>
                <p className="mt-1 text-slate-600">{rr.message}</p>

                {/* Metrics */}
                {Object.keys(rr.metrics || {}).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(rr.metrics).map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-blue-700"
                      >
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                )}

                {/* Quick Live Param Edit */}
                {cfg && Object.keys(cfg.params || {}).length > 0 && (
                  <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-slate-200 pt-2">
                    {Object.entries(cfg.params).map(([k, v]) => (
                      <div key={k} className="flex items-center gap-1">
                        <span className="truncate text-[10px] text-slate-500" title={k}>
                          {k}:
                        </span>
                        <input
                          value={drafts[k] ?? String(v)}
                          onChange={(e) =>
                            setParamDrafts((prev) => ({
                              ...prev,
                              [rr.rule_id]: { ...(prev[rr.rule_id] || {}), [k]: e.target.value },
                            }))
                          }
                          onBlur={(e) => {
                            const raw = e.target.value;
                            const typed =
                              typeof v === "number"
                                ? Number(raw)
                                : typeof v === "boolean"
                                ? raw === "true"
                                : raw;
                            sendCmd({
                              action: "update_params",
                              rule_id: rr.rule_id,
                              params: { [k]: typed },
                            });
                          }}
                          className="w-full rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] text-slate-800"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {(!frameData?.rule_results || frameData.rule_results.length === 0) && (
            <p className="text-xs text-slate-500">本專案尚未啟用判斷規則，目前僅顯示原始 YOLO 偵測框。</p>
          )}
        </div>

        {/* Event Log */}
        <div className="flex h-48 flex-col rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-800">即時觸發事件日誌</h3>
            {onOpenReview && (
              <button
                onClick={() => onOpenReview(runId, frameData?.video_id)}
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                開啟檢閱器確認完整片段 →
              </button>
            )}
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
            {(frameData?.event_log || []).map((ev, i) => (
              <div
                key={i}
                className="flex items-start justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5"
              >
                <div>
                  <span className="font-mono font-semibold text-rose-600">
                    #{ev.frame_idx} ({ev.t}s)
                  </span>{" "}
                  <span className="font-medium text-slate-800">{ev.rule_name}</span>
                  <div className="text-slate-600">{ev.message}</div>
                </div>
                {onOpenReview && ev.video_id && (
                  <button
                    onClick={() => onOpenReview(runId, ev.video_id)}
                    className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-100"
                    title="跳至連續檢閱器查看前後片段"
                  >
                    檢閱
                  </button>
                )}
              </div>
            ))}
            {(!frameData?.event_log || frameData.event_log.length === 0) && (
              <p className="text-slate-400">尚未觸發任何警報事件。</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
