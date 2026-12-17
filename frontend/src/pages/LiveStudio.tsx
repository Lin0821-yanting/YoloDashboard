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
import { ViewfinderReticles } from "../components/ViewfinderReticles";
import { LiveFramePayload, OverlayItem, Project, RoiItem } from "../types";
import { getNextRoiName } from "../utils/roiNaming";
import { formatRuleParamLabel } from "../utils/ruleLabels";

interface LiveStudioProps {
  runId: string | null;
  project: Project | null;
  projects?: Project[];
  onRefreshProjects: () => Promise<void>;
  onStartProject?: (projectId: string) => Promise<void>;
  onGoProjects?: () => void;
  onGoBatchWall: (runId: string) => void;
  onOpenReview?: (runId: string, videoId?: string) => void;
}

export const LiveStudio: React.FC<LiveStudioProps> = ({
  runId,
  project,
  projects = [],
  onRefreshProjects,
  onStartProject,
  onGoProjects,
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
  const [roiNameInput, setRoiNameInput] = useState(() =>
    getNextRoiName(project?.rois || [], "polygon")
  );
  const [paramDrafts, setParamDrafts] = useState<Record<string, Record<string, string>>>({});
  const [appliedParamKey, setAppliedParamKey] = useState<string>("");
  const [startingProjectId, setStartingProjectId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string>("");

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
        } else if (msg.type === "rules_reloaded") {
          setPendingTip("已重載規則模組（保留目前微調參數與累計狀態）");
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
    const modeType = drawMode === "line" ? "line" : "polygon";
    const cleanName = roiNameInput.trim() || getNextRoiName(project.rois || [], modeType);
    const newRoi: RoiItem = {
      id: cleanName,
      name: cleanName,
      type: modeType,
      points,
      color: modeType === "line" ? "#f59e0b" : "#a855f7",
    };
    const nextRois = [...(project.rois || []).filter((r) => r.name !== cleanName), newRoi];
    setDrawMode("none");
    setRoiNameInput(getNextRoiName(nextRois, modeType));
    await api.updateProject(project.id, { rois: nextRois });
    await sendCmd({ action: "update_rois", rois: nextRois });
    await onRefreshProjects();
  };

  const commitParam = (ruleId: string, key: string, originalVal: unknown, raw: string) => {
    let typed: unknown = raw;
    if (typeof originalVal === "number") {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return;
      typed = parsed;
    } else if (typeof originalVal === "boolean") {
      typed = raw === "true";
    }
    sendCmd({
      action: "update_params",
      rule_id: ruleId,
      params: { [key]: typed },
    });
    const badgeKey = `${ruleId}:${key}`;
    setAppliedParamKey(badgeKey);
    window.setTimeout(() => {
      setAppliedParamKey((prev) => (prev === badgeKey ? "" : prev));
    }, 1800);
  };

  if (!runId) {
    return (
      <div className="flex h-full items-center justify-center p-6" translate="no">
        <div className="studio-panel w-full max-w-2xl p-6 text-xs">
          <div className="flex items-start justify-between gap-4 border-b border-zinc-100 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                <Activity className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-zinc-900">即時監控與互動除錯室</h2>
                <p className="mt-0.5 text-[11px] text-zinc-500">
                  選擇下方現有流程直接啟動即時辨識，或先至「場景與規則」編排攝影機／影片工作流
                </p>
              </div>
            </div>
            {onGoProjects && (
              <button
                type="button"
                onClick={onGoProjects}
                className="shrink-0 rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                前往場景與規則 →
              </button>
            )}
          </div>

          {launchError && (
            <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-rose-700">
              {launchError}
            </div>
          )}

          <div className="mt-4 space-y-2">
            <div className="text-[11px] font-bold text-zinc-500">可立即啟動的流程專案 ({projects.length})</div>
            {projects.length > 0 && onStartProject ? (
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2.5 transition hover:border-indigo-300 hover:bg-white"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-bold text-zinc-900">{p.name}</div>
                      <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-400">
                        {p.source_type} · {(p.rules || []).filter((r) => r.enabled).length} 規則 ·{" "}
                        {p.model_path.split(/[\\/]/).pop()}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={startingProjectId === p.id}
                      onClick={async () => {
                        setStartingProjectId(p.id);
                        setLaunchError("");
                        try {
                          await onStartProject(p.id);
                        } catch (e) {
                          setLaunchError(e instanceof Error ? e.message : String(e));
                        } finally {
                          setStartingProjectId(null);
                        }
                      }}
                      className="flex shrink-0 items-center gap-1.5 rounded-full bg-indigo-600 px-3.5 py-1.5 font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3" />
                      <span>{startingProjectId === p.id ? "啟動中..." : "立即監控"}</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-zinc-200 p-6 text-center text-zinc-400">
                尚無儲存的場景流程，請先前往「場景與規則」套用行業範本或建立新專案。
              </div>
            )}
          </div>
        </div>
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
    <div key={runId} className="grid h-full grid-cols-12 gap-4 p-4">
      {/* Left: Video Canvas + Controls */}
      <div className="col-span-8 flex flex-col gap-3 overflow-hidden xl:col-span-9">
        {/* Top HUD Bar */}
        <div className="studio-panel flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-3">
            <span className="font-semibold text-zinc-900">
              {frameData?.filename || "等待影像中..."}
            </span>
            {frameData?.video_total && frameData.video_total > 1 && (
              <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-medium text-zinc-700">
                影片 {frameData.video_index}/{frameData.video_total}
              </span>
            )}
            <span className="font-mono text-[11px] tabular-nums text-zinc-500">
              #{frameData?.frame_idx ?? 0}
              {frameData?.total_frames ? ` / ${frameData.total_frames}` : ""} ·{" "}
              {frameData?.actual_fps ?? "-"} FPS
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setShowBoxes((v) => !v)}
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                showBoxes
                  ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                  : "border-zinc-200 bg-white text-zinc-500 hover:text-zinc-800"
              }`}
            >
              <Eye className="h-3 w-3" />
              <span>偵測框</span>
            </button>
            <button
              onClick={() => setShowRois((v) => !v)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                showRois
                  ? "border-violet-200 bg-violet-50 text-violet-700"
                  : "border-zinc-200 bg-white text-zinc-500 hover:text-zinc-800"
              }`}
            >
              ROI
            </button>
            <button
              onClick={() => setShowRuleOverlays((v) => !v)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                showRuleOverlays
                  ? "border-rose-200 bg-rose-50 text-rose-700"
                  : "border-zinc-200 bg-white text-zinc-500 hover:text-zinc-800"
              }`}
            >
              規則標註
            </button>

            <div className="mx-1 h-4 w-px bg-zinc-200" />
            <input
              value={roiNameInput}
              onChange={(e) => setRoiNameInput(e.target.value)}
              placeholder="區域名稱"
              className="w-20 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[11px] text-zinc-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
            />
            <button
              onClick={() => {
                if (drawMode === "polygon") {
                  setDrawMode("none");
                } else {
                  setRoiNameInput(getNextRoiName(project?.rois || [], "polygon"));
                  setDrawMode("polygon");
                }
              }}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                drawMode === "polygon"
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
              title="點擊畫出多邊形頂點，雙擊完成"
            >
              <Pentagon className="h-3 w-3" />
              <span>畫區域</span>
            </button>
            <button
              onClick={() => {
                if (drawMode === "line") {
                  setDrawMode("none");
                } else {
                  setRoiNameInput(getNextRoiName(project?.rois || [], "line"));
                  setDrawMode("line");
                }
              }}
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                drawMode === "line"
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
              title="點擊兩點畫出越線線段"
            >
              <Slash className="h-3 w-3" />
              <span>畫越線</span>
            </button>
          </div>
        </div>

        <div key="live-notices" className="flex flex-col gap-2 empty:hidden">
          {drawMode !== "none" && (
            <div key="notice-draw" className="rounded-xl border border-indigo-200 bg-indigo-50/80 px-3.5 py-2 text-xs text-indigo-900">
              <span>
                {drawMode === "polygon"
                  ? `繪製 ROI 多邊形 [${roiNameInput}]：請在下方影像點擊頂點，雙擊左鍵完成繪製。`
                  : `繪製越線 [${roiNameInput}]：請在下方影像依序點擊起點與終點（2 點自動完成）。`}
              </span>
            </div>
          )}

          {wsError && (
            <div key="notice-ws" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
              <span>{wsError}</span>
            </div>
          )}

          {isFinished && (
            <div key="notice-finished" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/80 px-4 py-2.5 text-xs text-emerald-900 shadow-xs">
              <div className="flex items-center gap-2 font-semibold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                <span>
                  本次任務已{runStatus === "stopped" ? "手動停止" : runStatus === "failed" ? "異常結束" : "全數辨識完成"}，結果已自動保存。
                </span>
              </div>
              <div className="flex items-center gap-2">
                {onOpenReview && (
                  <button
                    key="btn-open-review"
                    onClick={() => onOpenReview(runId, frameData?.video_id)}
                    className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-3.5 py-1.5 font-semibold text-white transition hover:bg-zinc-800"
                  >
                    <Film className="h-3.5 w-3.5" />
                    <span>前往結果檢閱台</span>
                  </button>
                )}
                <button
                  key="btn-open-wall"
                  onClick={() => onGoBatchWall(runId)}
                  className="flex items-center gap-1 rounded-full border border-emerald-300/80 bg-white px-3 py-1.5 font-semibold text-emerald-800 hover:bg-emerald-100/60"
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>總覽封面</span>
                </button>
              </div>
            </div>
          )}

          {!isFinished && pendingTip && (
            <div key="notice-tip" className="rounded-xl border border-amber-200/80 bg-amber-50/90 px-3.5 py-1.5 text-[11px] font-medium text-amber-800">
              <span>{pendingTip}</span>
            </div>
          )}
        </div>

        {/* Obsidian Media Stage */}
        <div className="studio-stage flex flex-1 items-center justify-center">
          <ViewfinderReticles label={isPaused ? "PAUSED · STEP DEBUG HUD" : "LIVE TELEMETRY STREAM"} />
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
            <div className="text-xs text-zinc-400">正在載入模型與讀取影像串流...</div>
          )}
        </div>

        {/* Floating Transport Dock */}
        <div className="studio-panel flex items-center justify-between px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            {isPaused ? (
              <button
                key="btn-resume"
                disabled={isFinished}
                onClick={() => sendCmd({ action: "resume" })}
                className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                <span>繼續</span>
              </button>
            ) : (
              <button
                key="btn-pause"
                disabled={isFinished}
                onClick={() => sendCmd({ action: "pause" })}
                className="flex items-center gap-1.5 rounded-full bg-zinc-900 px-4 py-1.5 font-semibold text-white shadow-sm transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Pause className="h-3.5 w-3.5" />
                <span>暫停</span>
              </button>
            )}
            <button
              key="btn-step-prev"
              disabled={isFinished}
              onClick={() => sendCmd({ action: "step", delta: -1 })}
              className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
              title="上一幀（自動暫停並回退已緩存的影格）"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>上一幀</span>
            </button>
            <button
              key="btn-step-next"
              disabled={isFinished}
              onClick={() => sendCmd({ action: "step", delta: 1 })}
              className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-40"
              title="下一幀（推論並推進 1 幀）"
            >
              <span>下一幀</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              key="btn-stop"
              disabled={isFinished}
              onClick={() => sendCmd({ action: "stop" })}
              className="flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50/70 px-3 py-1.5 font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Square className="h-3.5 w-3.5" />
              <span>停止</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex items-center gap-0.5 rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5">
              {[0.25, 0.5, 1, 2].map((r) => (
                <button
                  key={r}
                  onClick={() => sendCmd({ action: "set_speed", rate: r })}
                  className={`rounded-full px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                    (frameData?.speed_rate ?? 1) === r
                      ? "bg-white text-zinc-900 shadow-xs"
                      : "text-zinc-500 hover:text-zinc-900"
                  }`}
                >
                  {r}x
                </button>
              ))}
            </div>

            <button
              onClick={() => onGoBatchWall(runId)}
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-3.5 py-1.5 font-semibold text-zinc-800 transition hover:bg-zinc-50"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-indigo-600" />
              <span>結果檢閱台</span>
            </button>
          </div>
        </div>
      </div>

      {/* Right: Logic Inspector */}
      <div className="col-span-4 flex flex-col gap-3 overflow-hidden xl:col-span-3">
        {/* Live Status Card */}
        <div className={`studio-panel border px-4 py-3 ${levelStyle}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold tracking-wide">
              <span
                className={`h-2 w-2 rounded-full ${
                  level === "alert"
                    ? "animate-pulse bg-rose-500"
                    : level === "warn"
                    ? "bg-amber-500"
                    : "bg-emerald-500"
                }`}
              />
              <span>
                {level === "alert" ? "觸發警報" : level === "warn" ? "規則警告" : "監控正常"} ·{" "}
                {runStatus}
              </span>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums">
              {frameData?.detections?.length ?? 0} 物件
            </span>
          </div>
        </div>

        {/* Live Analytics KPI Summary */}
        <div className="grid grid-cols-3 gap-2">
          <div className="studio-panel px-3 py-2 text-center">
            <div className="text-[10px] text-zinc-400">偵測目標</div>
            <div className="font-mono text-sm font-extrabold text-zinc-900">
              {frameData?.detections?.length ?? 0}
            </div>
          </div>
          <div className="studio-panel px-3 py-2 text-center">
            <div className="text-[10px] text-zinc-400">推論速度</div>
            <div className="font-mono text-sm font-extrabold text-indigo-600">
              {frameData?.actual_fps ?? "-"} <span className="text-[10px] font-normal">FPS</span>
            </div>
          </div>
          <div className="studio-panel px-3 py-2 text-center">
            <div className="text-[10px] text-zinc-400">觸發事件</div>
            <div className="font-mono text-sm font-extrabold text-rose-600">
              {frameData?.event_log?.length ?? 0}
            </div>
          </div>
        </div>

        {/* Rule Results & Live Param Tuning */}
        <div className="studio-panel flex flex-1 flex-col gap-2.5 overflow-y-auto p-4">
          <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-zinc-900">即時規則判斷與調參</h3>
              <p className="text-[10px] text-zinc-400">暫停時可直接修改參數並即時生效</p>
            </div>
            <button
              onClick={() => sendCmd({ action: "reload_rules" })}
              title="重新載入自訂 .py 規則腳本（保留目前微調參數）"
              className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50"
            >
              <RefreshCw className="h-3 w-3 text-indigo-600" />
              <span>重載規則</span>
            </button>
          </div>

          {(frameData?.rule_results || []).map((rr) => {
            const cfg = project?.rules?.find((r) => r.rule_id === rr.rule_id);
            const drafts = paramDrafts[rr.rule_id] || {};
            return (
              <div
                key={rr.rule_id}
                className={`rounded-xl border p-3 text-xs transition ${
                  rr.triggered
                    ? "border-rose-200 bg-rose-50/50"
                    : "border-zinc-200/80 bg-zinc-50/50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-900">{rr.rule_name}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      rr.triggered
                        ? "bg-rose-500/10 text-rose-700"
                        : rr.level === "warn"
                        ? "bg-amber-500/10 text-amber-700"
                        : "bg-emerald-500/10 text-emerald-700"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        rr.triggered
                          ? "bg-rose-500"
                          : rr.level === "warn"
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                      }`}
                    />
                    <span>{rr.triggered ? "觸發" : rr.level.toUpperCase()}</span>
                  </span>
                </div>
                <p className="mt-1 text-zinc-600">{rr.message}</p>

                {/* Metrics */}
                {Object.keys(rr.metrics || {}).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {Object.entries(rr.metrics).map(([k, v]) => (
                      <span
                        key={k}
                        className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 font-mono text-[10px] text-indigo-700"
                      >
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                )}

                {/* Quick Live Param Edit */}
                {cfg && Object.keys(cfg.params || {}).length > 0 && (
                  <div className="mt-2.5 grid grid-cols-1 gap-1.5 border-t border-zinc-200/70 pt-2">
                    {Object.entries(cfg.params).map(([k, v]) => {
                      const badgeKey = `${rr.rule_id}:${k}`;
                      const isApplied = appliedParamKey === badgeKey;
                      const currentVal = drafts[k] ?? String(v);
                      return (
                        <div key={k} className="flex items-center justify-between gap-2">
                          <span className="truncate text-[10px] font-medium text-zinc-600" title={k}>
                            {formatRuleParamLabel(k)}
                          </span>
                          <div className="flex w-28 shrink-0 items-center gap-1">
                            {k === "direction" ? (
                              <select
                                value={currentVal}
                                onChange={(e) => {
                                  setParamDrafts((prev) => ({
                                    ...prev,
                                    [rr.rule_id]: { ...(prev[rr.rule_id] || {}), [k]: e.target.value },
                                  }));
                                  commitParam(rr.rule_id, k, v, e.target.value);
                                }}
                                className="w-full rounded-lg border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] text-zinc-800"
                              >
                                <option value="both">雙向進出</option>
                                <option value="A_to_B">進入 A→B</option>
                                <option value="B_to_A">離開 B→A</option>
                              </select>
                            ) : k === "anchor" ? (
                              <select
                                value={currentVal}
                                onChange={(e) => {
                                  setParamDrafts((prev) => ({
                                    ...prev,
                                    [rr.rule_id]: { ...(prev[rr.rule_id] || {}), [k]: e.target.value },
                                  }));
                                  commitParam(rr.rule_id, k, v, e.target.value);
                                }}
                                className="w-full rounded-lg border border-zinc-200 bg-white px-1.5 py-0.5 text-[10px] text-zinc-800"
                              >
                                <option value="center">中心 center</option>
                                <option value="bottom">腳底 bottom</option>
                              </select>
                            ) : (
                              <input
                                value={currentVal}
                                onChange={(e) =>
                                  setParamDrafts((prev) => ({
                                    ...prev,
                                    [rr.rule_id]: { ...(prev[rr.rule_id] || {}), [k]: e.target.value },
                                  }))
                                }
                                onBlur={(e) => commitParam(rr.rule_id, k, v, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    commitParam(rr.rule_id, k, v, (e.target as HTMLInputElement).value);
                                    (e.target as HTMLInputElement).blur();
                                  }
                                }}
                                className={`w-full rounded-lg border bg-white px-2 py-0.5 font-mono text-[11px] text-zinc-900 transition focus:border-indigo-400 focus:outline-none ${
                                  isApplied ? "border-emerald-400 ring-1 ring-emerald-200" : "border-zinc-200"
                                }`}
                              />
                            )}
                            {isApplied && (
                              <span key="applied" className="shrink-0 text-[10px] font-semibold text-emerald-600">
                                ✓
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {(!frameData?.rule_results || frameData.rule_results.length === 0) && (
            <p className="text-xs text-zinc-400">本專案尚未啟用判斷規則，目前僅顯示原始 YOLO 偵測框。</p>
          )}
        </div>

        {/* Event Log */}
        <div className="studio-panel flex h-48 flex-col p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold text-zinc-900">即時觸發事件日誌</h3>
            {onOpenReview && (
              <button
                onClick={() => onOpenReview(runId, frameData?.video_id)}
                className="text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                開啟檢閱器確認完整片段 →
              </button>
            )}
          </div>
          <div className="flex-1 space-y-1.5 overflow-y-auto text-[11px]">
            {(frameData?.event_log || []).map((ev, i) => (
              <div
                key={i}
                className="flex items-start justify-between gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/70 px-2.5 py-1.5"
              >
                <div>
                  <span className="font-mono font-semibold text-rose-600">
                    #{ev.frame_idx} ({ev.t}s)
                  </span>{" "}
                  <span className="font-medium text-zinc-800">{ev.rule_name}</span>
                  <div className="text-zinc-600">{ev.message}</div>
                </div>
                {onOpenReview && ev.video_id && (
                  <button
                    onClick={() => onOpenReview(runId, ev.video_id)}
                    className="shrink-0 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-700 hover:bg-zinc-100"
                    title="跳至連續檢閱器查看前後片段"
                  >
                    檢閱
                  </button>
                )}
              </div>
            ))}
            {(!frameData?.event_log || frameData.event_log.length === 0) && (
              <p className="text-zinc-400">尚未觸發任何警報事件。</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
