import React, { useEffect, useState } from "react";
import { Pentagon, Slash, Trash2 } from "lucide-react";
import { CanvasOverlay } from "./CanvasOverlay";
import { ViewfinderReticles } from "./ViewfinderReticles";
import { RoiItem } from "../types";
import { getNextRoiName } from "../utils/roiNaming";

interface RoiEditorPanelProps {
  previewBase64?: string;
  width?: number;
  height?: number;
  rois: RoiItem[];
  onChangeRois: (rois: RoiItem[]) => void;
  defaultRoiName?: string;
  onFetchPreview?: () => void;
  fetchingPreview?: boolean;
  triggerDrawSignal?: { mode: "polygon" | "line"; seq: number } | null;
}

export const RoiEditorPanel: React.FC<RoiEditorPanelProps> = ({
  previewBase64,
  width = 640,
  height = 360,
  rois,
  onChangeRois,
  defaultRoiName = "zone_a",
  onFetchPreview,
  fetchingPreview = false,
  triggerDrawSignal = null,
}) => {
  const [drawMode, setDrawMode] = useState<"none" | "polygon" | "line">("none");
  const [roiName, setRoiName] = useState(() => getNextRoiName(rois, "polygon") || defaultRoiName);

  useEffect(() => {
    if (triggerDrawSignal) {
      setRoiName(getNextRoiName(rois, triggerDrawSignal.mode));
      setDrawMode(triggerDrawSignal.mode);
    }
  }, [triggerDrawSignal?.seq]);

  const handleFinishDraw = (points: [number, number][]) => {
    const modeType = drawMode === "line" ? "line" : "polygon";
    const cleanName = roiName.trim() || getNextRoiName(rois, modeType);
    const newRoi: RoiItem = {
      id: cleanName,
      name: cleanName,
      type: modeType,
      points,
      color: modeType === "line" ? "#f59e0b" : "#a855f7",
    };
    const nextRois = [...rois.filter((r) => r.name !== cleanName), newRoi];
    onChangeRois(nextRois);
    setDrawMode("none");
    setRoiName(getNextRoiName(nextRois, modeType));
  };

  return (
    <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/60 p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-zinc-900">
            監控區域 (ROI) 與越線標記 ({rois.length})
          </span>
          {onFetchPreview && !previewBase64 && (
            <button
              type="button"
              onClick={onFetchPreview}
              disabled={fetchingPreview}
              className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
            >
              {fetchingPreview ? "擷取中..." : "擷取來源畫面"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          <input
            value={roiName}
            onChange={(e) => setRoiName(e.target.value)}
            placeholder="區域名稱 (zone_a)"
            className="w-24 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-800 focus:border-indigo-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              if (drawMode === "polygon") {
                setDrawMode("none");
              } else {
                setRoiName(getNextRoiName(rois, "polygon"));
                setDrawMode("polygon");
              }
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition ${
              drawMode === "polygon"
                ? "bg-zinc-900 text-white"
                : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100"
            }`}
          >
            <Pentagon className="h-3 w-3" />
            <span>畫區域</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (drawMode === "line") {
                setDrawMode("none");
              } else {
                setRoiName(getNextRoiName(rois, "line"));
                setDrawMode("line");
              }
            }}
            className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition ${
              drawMode === "line"
                ? "bg-zinc-900 text-white"
                : "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100"
            }`}
          >
            <Slash className="h-3 w-3" />
            <span>畫越線</span>
          </button>
        </div>
      </div>

      {drawMode !== "none" && (
        <div className="mb-2.5 rounded-xl border border-indigo-200 bg-indigo-50/80 px-3 py-1.5 text-[11px] text-indigo-900">
          {drawMode === "polygon"
            ? `正在畫區域 [${roiName || "zone_a"}]：在下方畫面依序點擊多邊形頂點，雙擊左鍵完成。`
            : `正在畫越線 [${roiName || "line_1"}]：在下方畫面點擊起點與終點（2 點完成）。`}
        </div>
      )}

      {/* Interactive Drawing Canvas */}
      <div className="studio-stage flex items-center justify-center rounded-xl">
        <ViewfinderReticles
          label={
            drawMode === "none"
              ? "ROI GEOMETRY CANVAS"
              : drawMode === "polygon"
              ? "DRAW POLYGON ROI"
              : "DRAW VIRTUAL LINE"
          }
        />
        {previewBase64 ? (
          <div className="relative inline-block">
            <img
              src={`data:image/jpeg;base64,${previewBase64}`}
              alt="ROI Frame"
              className="block max-h-56 w-auto select-none object-contain"
            />
            <CanvasOverlay
              width={width}
              height={height}
              detections={[]}
              overlays={[]}
              rois={rois}
              showBoxes={false}
              showRois={true}
              showRuleOverlays={false}
              drawMode={drawMode}
              onFinishDraw={handleFinishDraw}
            />
          </div>
        ) : (
          <div className="relative h-40 w-full">
            <div className="flex h-full items-center justify-center text-[11px] text-slate-400">
              {rois.length > 0
                ? "已套用預設區域座標（點擊上方「擷取來源畫面」可對齊實際畫面重畫）"
                : "尚未載入預覽畫面，可點擊上方「擷取來源畫面來畫區域」或先預檢"}
            </div>
            <CanvasOverlay
              width={640}
              height={360}
              detections={[]}
              overlays={[]}
              rois={rois}
              showBoxes={false}
              showRois={true}
              showRuleOverlays={false}
              drawMode={drawMode}
              onFinishDraw={handleFinishDraw}
            />
          </div>
        )}
      </div>

      {rois.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {rois.map((r) => (
              <span
                key={r.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: r.color || "#a855f7" }}
                />
                {r.name} ({r.type === "line" ? "越線" : "區域"})
                <button
                  type="button"
                  onClick={() => onChangeRois(rois.filter((x) => x.id !== r.id))}
                  className="text-slate-400 hover:text-rose-600"
                  title="移除此區域"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={() => onChangeRois([])}
            className="text-[11px] text-slate-400 hover:text-rose-600"
          >
            清空全部
          </button>
        </div>
      )}
    </div>
  );
};
