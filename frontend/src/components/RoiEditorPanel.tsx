import React, { useState } from "react";
import { Pentagon, Slash, Trash2 } from "lucide-react";
import { CanvasOverlay } from "./CanvasOverlay";
import { RoiItem } from "../types";

interface RoiEditorPanelProps {
  previewBase64?: string;
  width?: number;
  height?: number;
  rois: RoiItem[];
  onChangeRois: (rois: RoiItem[]) => void;
  defaultRoiName?: string;
  onFetchPreview?: () => void;
  fetchingPreview?: boolean;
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
}) => {
  const [drawMode, setDrawMode] = useState<"none" | "polygon" | "line">("none");
  const [roiName, setRoiName] = useState(defaultRoiName);

  const handleFinishDraw = (points: [number, number][]) => {
    const cleanName = roiName.trim() || (drawMode === "line" ? "line_1" : "zone_a");
    const newRoi: RoiItem = {
      id: cleanName,
      name: cleanName,
      type: drawMode === "line" ? "line" : "polygon",
      points,
      color: drawMode === "line" ? "#f59e0b" : "#a855f7",
    };
    onChangeRois([...rois.filter((r) => r.name !== cleanName), newRoi]);
    setDrawMode("none");
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-800">
            區域 (ROI) 與越線標記 ({rois.length})
          </span>
          {onFetchPreview && !previewBase64 && (
            <button
              type="button"
              onClick={onFetchPreview}
              disabled={fetchingPreview}
              className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
            >
              {fetchingPreview ? "擷取中..." : "擷取來源畫面來畫區域"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          <input
            value={roiName}
            onChange={(e) => setRoiName(e.target.value)}
            placeholder="名稱如 zone_a"
            className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
          />
          <button
            type="button"
            onClick={() => setDrawMode(drawMode === "polygon" ? "none" : "polygon")}
            className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
              drawMode === "polygon"
                ? "bg-blue-600 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            <Pentagon className="h-3.5 w-3.5" /> 畫區域
          </button>
          <button
            type="button"
            onClick={() => setDrawMode(drawMode === "line" ? "none" : "line")}
            className={`flex items-center gap-1 rounded-md px-2 py-1 font-medium ${
              drawMode === "line"
                ? "bg-amber-500 text-white"
                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
            }`}
          >
            <Slash className="h-3.5 w-3.5" /> 畫越線
          </button>
        </div>
      </div>

      {drawMode !== "none" && (
        <div className="mb-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] text-blue-800">
          {drawMode === "polygon"
            ? `正在畫區域 [${roiName || "zone_a"}]：在下方畫面依序點擊多邊形頂點，雙擊左鍵完成。`
            : `正在畫越線 [${roiName || "line_1"}]：在下方畫面點擊起點與終點（2 點完成）。`}
        </div>
      )}

      {/* Interactive Drawing Canvas */}
      <div className="relative flex items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-900">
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
