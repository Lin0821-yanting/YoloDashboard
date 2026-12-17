import React from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Cpu,
  FolderOpen,
  History,
  LayoutGrid,
  Package,
  Pentagon,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Video,
  XCircle,
} from "lucide-react";
import {
  DeviceInfo,
  ImageOpInstance,
  ModelInspectInfo,
  PreflightResponse,
  Project,
  ProjectRuleConfig,
  RoiItem,
  RuleMeta,
  RunRecord,
} from "../types";
import { PreprocessOpsPanel } from "./PreprocessOpsPanel";
import { RoiEditorPanel } from "./RoiEditorPanel";
import { WorkflowNodeSelection } from "./WorkflowTypes";
import {
  COMMON_TARGET_CLASSES,
  formatRuleParamHint,
  formatRuleParamLabel,
} from "../utils/ruleLabels";

export interface WorkflowFormState {
  name: string;
  model_path: string;
  source_type: Project["source_type"];
  source_uri: string;
  conf_threshold: number;
  tracker: string;
  imgsz: number;
  frame_stride: number;
}

interface WorkflowInspectorProps {
  selection: WorkflowNodeSelection;
  form: WorkflowFormState;
  onChangeForm: (patch: Partial<WorkflowFormState>) => void;
  preprocessOps: ImageOpInstance[];
  onChangePreprocessOps: (ops: ImageOpInstance[]) => void;
  rois: RoiItem[];
  onChangeRois: (rois: RoiItem[]) => void;
  rules: RuleMeta[];
  ruleConfigs: ProjectRuleConfig[];
  onUpdateRuleParam: (ruleId: string, key: string, value: string | number | boolean) => void;
  onToggleRule: (meta: RuleMeta) => void;
  onRemoveRule: (ruleId: string) => void;
  localModels: { name: string; path: string }[];
  presetModels: { name: string; label: string; task: string }[];
  modelInfo: ModelInspectInfo | null;
  inspectingModel: boolean;
  onInspectModel: (loadIfMissing?: boolean) => void;
  onApplyClassToRule: (clsName: string) => void;
  preflight: PreflightResponse | null;
  runningPreflight: boolean;
  onRunPreflight: (loadModel?: boolean) => void;
  uploadingSource: boolean;
  onUploadVideos: (files: FileList | null) => void;
  onOpenPicker: (mode: "dir" | "video" | "model", target: "model" | "source") => void;
  projectRuns: RunRecord[];
  onOpenBatchRun?: (runId: string) => void;
  onSelectRoiNode?: () => void;
  deviceInfo?: DeviceInfo | null;
  triggerDrawSignal: { mode: "polygon" | "line"; seq: number } | null;
}

export const WorkflowInspector: React.FC<WorkflowInspectorProps> = ({
  selection,
  form,
  onChangeForm,
  preprocessOps,
  onChangePreprocessOps,
  rois,
  onChangeRois,
  rules,
  ruleConfigs,
  onUpdateRuleParam,
  onToggleRule,
  onRemoveRule,
  localModels,
  presetModels,
  modelInfo,
  inspectingModel,
  onInspectModel,
  onApplyClassToRule,
  preflight,
  runningPreflight,
  onRunPreflight,
  uploadingSource,
  onUploadVideos,
  onOpenPicker,
  projectRuns,
  onOpenBatchRun,
  onSelectRoiNode,
  deviceInfo,
  triggerDrawSignal,
}) => {
  const renderHeader = (icon: React.ReactNode, title: string, subtitle: string) => (
    <div className="mb-3 flex items-center gap-2.5 border-b border-zinc-100 pb-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
        {icon}
      </div>
      <div className="min-w-0">
        <h3 className="truncate text-xs font-bold text-zinc-900">{title}</h3>
        <p className="truncate text-[11px] text-zinc-400">{subtitle}</p>
      </div>
    </div>
  );

  return (
    <aside className="studio-panel col-span-4 flex flex-col overflow-hidden p-4" translate="no">
      <div className="flex-1 overflow-y-auto pr-0.5 text-xs">
        {selection.kind === "source" && (
          <div>
            {renderHeader(<Video className="h-4 w-4" />, "節點參數：影像來源輸入", "設定專案名稱、資料夾、單一影片或串流")}

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-700">專案名稱</label>
                <input
                  value={form.name}
                  onChange={(e) => onChangeForm({ name: e.target.value })}
                  className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-zinc-700">來源類型</label>
                <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                  {[
                    { id: "folder", label: "資料夾批次", icon: <FolderOpen className="h-3.5 w-3.5" /> },
                    { id: "video", label: "單一影片", icon: <Video className="h-3.5 w-3.5" /> },
                    { id: "webcam", label: "本機 Webcam", icon: <Camera className="h-3.5 w-3.5" /> },
                    { id: "rtsp", label: "RTSP 串流", icon: <Video className="h-3.5 w-3.5" /> },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() =>
                        onChangeForm({
                          source_type: st.id as Project["source_type"],
                          source_uri:
                            st.id === "webcam" && !form.source_uri ? "0" : form.source_uri,
                        })
                      }
                      className={`flex items-center justify-center gap-1.5 rounded-lg border py-1.5 font-semibold transition ${
                        form.source_type === st.id
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                          : "border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50"
                      }`}
                    >
                      {st.icon}
                      <span>{st.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-zinc-700">來源路徑 / URI</label>
                <div className="flex gap-1.5">
                  <input
                    value={form.source_uri}
                    onChange={(e) => onChangeForm({ source_uri: e.target.value })}
                    placeholder={
                      form.source_type === "webcam"
                        ? "0"
                        : form.source_type === "rtsp"
                        ? "rtsp://user:pass@ip:554/stream"
                        : "選擇資料夾、檔案或拖曳影片至下方"
                    }
                    className="flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 focus:border-indigo-400 focus:outline-none"
                  />
                  {(form.source_type === "folder" || form.source_type === "video") && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPicker(form.source_type === "folder" ? "dir" : "video", "source")
                      }
                      className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>瀏覽</span>
                    </button>
                  )}
                </div>
              </div>

              {(form.source_type === "folder" || form.source_type === "video") && (
                <label
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    onUploadVideos(e.dataTransfer.files);
                  }}
                  className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-indigo-300 bg-indigo-50/20 px-3 py-4 text-center transition hover:border-indigo-500 hover:bg-indigo-50/40"
                >
                  <Upload className="mb-1.5 h-5 w-5 text-indigo-500" />
                  <span className="font-semibold text-zinc-800">
                    {uploadingSource ? "正在上傳影片..." : "點擊或拖曳多部影片檔案至此上傳"}
                  </span>
                  <span className="mt-0.5 text-[10px] text-zinc-400">支援 MP4 / AVI / MOV / MKV</span>
                  <input
                    type="file"
                    accept="video/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      onUploadVideos(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>
              )}

              {preflight?.source_meta.raw_preview_jpeg_b64 && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-2">
                  <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-500">
                    <span>來源首幀畫面預覽</span>
                    <span className="font-mono">
                      {preflight.source_meta.width}×{preflight.source_meta.height} · {preflight.source_meta.fps} FPS
                    </span>
                  </div>
                  <img
                    src={`data:image/jpeg;base64,${preflight.source_meta.raw_preview_jpeg_b64}`}
                    alt="Source preview"
                    className="max-h-40 w-full rounded-lg bg-black object-contain"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {selection.kind === "preprocess" && (
          <div>
            {renderHeader(
              <SlidersHorizontal className="h-4 w-4" />,
              "節點參數：影像前處理串接",
              "依序對每幀套用 OpenCV 前處理，可調整參數與順序"
            )}
            <PreprocessOpsPanel
              alwaysExpanded
              ops={preprocessOps}
              onChangeOps={onChangePreprocessOps}
              rawPreviewB64={preflight?.source_meta.raw_preview_jpeg_b64}
              processedPreviewB64={preflight?.source_meta.preview_jpeg_b64}
              onPreview={() => onRunPreflight(false)}
              previewLoading={runningPreflight}
              hasSource={Boolean(form.source_uri.trim())}
            />
          </div>
        )}

        {selection.kind === "model" && (
          <div>
            {renderHeader(
              <Cpu className="h-4 w-4" />,
              "節點參數：YOLO 推論與追蹤引擎",
              `目前裝置：${deviceInfo?.device_name || "CPU"}`
            )}

            <div className="space-y-3.5">
              {/* Model file picker */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <label className="flex items-center gap-1.5 font-semibold text-zinc-800">
                    <Package className="h-3.5 w-3.5 text-indigo-600" />
                    <span>模型權重 (.pt)</span>
                  </label>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenPicker("model", "model")}
                      className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                    >
                      瀏覽 .pt
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspectModel(true)}
                      disabled={inspectingModel}
                      className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                    >
                      {inspectingModel ? "讀取中..." : "檢查模型類別"}
                    </button>
                  </div>
                </div>

                <select
                  value={
                    [...localModels.map((m) => m.path), ...presetModels.map((m) => m.name)].includes(
                      form.model_path
                    )
                      ? form.model_path
                      : "__custom__"
                  }
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") {
                      onChangeForm({ model_path: e.target.value });
                    }
                  }}
                  className="mb-2 w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-800"
                >
                  {localModels.length > 0 && (
                    <optgroup label="本機偵測到的模型 (.pt)">
                      {localModels.map((m) => (
                        <option key={m.path} value={m.path}>
                          {m.name} ({m.path})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Ultralytics 官方預訓練模型">
                    {presetModels.map((m) => (
                      <option key={m.name} value={m.name}>
                        {m.name} — {m.label}
                      </option>
                    ))}
                  </optgroup>
                  <option value="__custom__">自訂路徑</option>
                </select>

                <input
                  value={form.model_path}
                  onChange={(e) => onChangeForm({ model_path: e.target.value })}
                  placeholder="例如 yolo11n.pt 或 C:\path\to\best.pt"
                  className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-zinc-800 focus:border-indigo-400 focus:outline-none"
                />

                {modelInfo && modelInfo.loaded && (
                  <div className="mt-2.5 rounded-lg border border-indigo-200 bg-white p-2 text-[11px]">
                    <div className="mb-1 flex items-center justify-between font-semibold text-indigo-700">
                      <span>
                        {modelInfo.task} · {modelInfo.class_count} 類（點擊填入規則）
                      </span>
                      {modelInfo.size_mb && <span className="font-mono">{modelInfo.size_mb} MB</span>}
                    </div>
                    <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {modelInfo.classes.slice(0, 40).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onApplyClassToRule(c.name)}
                          className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] text-zinc-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700"
                        >
                          {c.id}:{c.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Quick Speed Presets */}
              <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3">
                <div className="mb-2 flex items-center justify-between font-semibold text-zinc-800">
                  <span>推論速度預設</span>
                  {!deviceInfo?.cuda_available && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-800">
                      CPU 建議選極速或均衡
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  {[
                    { label: "極速篩片", sub: "320px · 3x", imgsz: 320, stride: 3 },
                    { label: "快速均衡", sub: "480px · 2x", imgsz: 480, stride: 2 },
                    { label: "標準精度", sub: "640px · 1x", imgsz: 640, stride: 1 },
                  ].map((preset) => {
                    const active =
                      form.imgsz === preset.imgsz && form.frame_stride === preset.stride;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          onChangeForm({ imgsz: preset.imgsz, frame_stride: preset.stride })
                        }
                        className={`rounded-lg border p-2 text-left transition ${
                          active
                            ? "border-indigo-500 bg-indigo-50 text-indigo-800"
                            : "border-zinc-200 bg-white text-zinc-700 hover:border-indigo-300"
                        }`}
                      >
                        <div className="font-bold">{preset.label}</div>
                        <div className="text-[10px] text-zinc-500">{preset.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Fine-tune params */}
              <div className="space-y-3 rounded-xl border border-zinc-200 bg-white p-3">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-semibold text-zinc-700">信心門檻 (conf_threshold)</span>
                    <span className="font-mono font-bold text-indigo-600">{form.conf_threshold}</span>
                  </div>
                  <input
                    type="range"
                    min="0.05"
                    max="0.95"
                    step="0.05"
                    value={form.conf_threshold}
                    onChange={(e) =>
                      onChangeForm({ conf_threshold: parseFloat(e.target.value) || 0.25 })
                    }
                    className="w-full accent-indigo-600"
                  />
                  <p className="mt-0.5 text-[10px] text-zinc-400">
                    建議設 0.25~0.4，讓後續 PR 參數掃描保有較寬的置信度微調空間。
                  </p>
                </div>

                <div>
                  <label className="mb-1 block font-semibold text-zinc-700">跨幀追蹤器</label>
                  <select
                    value={form.tracker}
                    onChange={(e) => onChangeForm({ tracker: e.target.value })}
                    className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-900"
                  >
                    <option value="bytetrack.yaml">ByteTrack（推薦・穩定快速）</option>
                    <option value="botsort.yaml">BoT-SORT（抗遮擋較佳）</option>
                    <option value="none">不追蹤（僅單幀偵測框）</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block font-semibold text-zinc-700">推論解析度</label>
                    <select
                      value={form.imgsz}
                      onChange={(e) => onChangeForm({ imgsz: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-900"
                    >
                      <option value={320}>320 px</option>
                      <option value={480}>480 px</option>
                      <option value={640}>640 px</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-zinc-700">跳幀倍率</label>
                    <select
                      value={form.frame_stride}
                      onChange={(e) => onChangeForm({ frame_stride: Number(e.target.value) })}
                      className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-900"
                    >
                      <option value={1}>1x（每幀）</option>
                      <option value={2}>2x 跳幀</option>
                      <option value={3}>3x 跳幀</option>
                      <option value={5}>5x 跳幀</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {selection.kind === "roi" && (
          <div>
            {renderHeader(
              <Pentagon className="h-4 w-4" />,
              "節點參數：ROI 警戒區與越線畫布",
              "點擊「擷取來源畫面」後直接框選多邊形或畫線，完成會自動遞增命名"
            )}
            <RoiEditorPanel
              previewBase64={preflight?.source_meta.preview_jpeg_b64}
              width={preflight?.source_meta.width || 640}
              height={preflight?.source_meta.height || 360}
              rois={rois}
              onChangeRois={onChangeRois}
              onFetchPreview={() => onRunPreflight(false)}
              fetchingPreview={runningPreflight}
              triggerDrawSignal={triggerDrawSignal}
            />
          </div>
        )}

        {selection.kind === "rule" && (() => {
          const meta = rules.find((r) => r.rule_id === selection.ruleId);
          const cfg = ruleConfigs.find((r) => r.rule_id === selection.ruleId);
          if (!meta) {
            return (
              <div className="p-4 text-center text-zinc-400">
                找不到規則 {selection.ruleId}，請從左側重新選擇。
              </div>
            );
          }
          const enabled = Boolean(cfg?.enabled);
          return (
            <div>
              {renderHeader(<ShieldAlert className="h-4 w-4" />, meta.name, meta.rule_id)}
              <div className="space-y-3">
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3">
                  <p className="text-[11px] leading-relaxed text-zinc-600">{meta.description}</p>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleRule(meta)}
                      className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                        enabled
                          ? "bg-emerald-600 text-white"
                          : "border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100"
                      }`}
                    >
                      {enabled ? "✓ 此規則已啟用" : "目前停用 · 點擊啟用"}
                    </button>
                    {cfg && (
                      <button
                        type="button"
                        onClick={() => onRemoveRule(meta.rule_id)}
                        className="flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>從流程移除</span>
                      </button>
                    )}
                  </div>
                </div>

                {meta.param_schema.length > 0 && (
                  <div className="space-y-2.5 rounded-xl border border-zinc-200 bg-white p-3">
                    <div className="text-[11px] font-bold text-zinc-800">規則參數微調</div>
                    {meta.param_schema.map((ps) => {
                      const val = cfg?.params?.[ps.key] ?? ps.default;
                      const labelText = formatRuleParamLabel(ps.key);
                      const hintText = formatRuleParamHint(ps.key);
                      const isClassField = [
                        "target_classes",
                        "trash_classes",
                        "target_class",
                        "primary_class",
                        "required_class",
                      ].includes(ps.key);
                      const isMultiClass = ps.key === "target_classes" || ps.key === "trash_classes";
                      const activeClasses = String(val || "")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const isRoiField = ps.key === "roi_name" || ps.key === "line_name";
                      const matchingRois = rois.filter((r) =>
                        ps.key === "line_name" ? r.type === "line" : r.type === "polygon"
                      );
                      const missingRoi =
                        isRoiField &&
                        String(val || "").trim().length > 0 &&
                        !rois.some((r) => r.name === String(val).trim());

                      return (
                        <div key={ps.key} className="space-y-1.5 border-b border-zinc-100 pb-2.5 last:border-0 last:pb-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <label className="text-[11px] font-bold text-zinc-800">
                              {labelText}{" "}
                              <span className="font-mono text-[10px] font-normal text-zinc-400">
                                ({ps.key})
                              </span>
                            </label>
                          </div>
                          {hintText && (
                            <div className="text-[10px] text-zinc-400">{hintText}</div>
                          )}
                          {ps.type === "bool" ? (
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) => onUpdateRuleParam(meta.rule_id, ps.key, e.target.checked)}
                              className="h-4 w-4 accent-indigo-600"
                            />
                          ) : ps.key === "direction" ? (
                            <select
                              value={String(val)}
                              onChange={(e) => onUpdateRuleParam(meta.rule_id, ps.key, e.target.value)}
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-800"
                            >
                              <option value="both">雙向同時計數：進入 (A → B) ＋ 離開 (B → A)</option>
                              <option value="A_to_B">僅計進入 (A → B)</option>
                              <option value="B_to_A">僅計離開 (B → A)</option>
                            </select>
                          ) : ps.key === "anchor" ? (
                            <select
                              value={String(val)}
                              onChange={(e) => onUpdateRuleParam(meta.rule_id, ps.key, e.target.value)}
                              className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs text-zinc-800"
                            >
                              <option value="center">中心點 (center)</option>
                              <option value="bottom">腳底點 (bottom)</option>
                            </select>
                          ) : (
                            <>
                              <input
                                type={ps.type === "int" || ps.type === "float" ? "number" : "text"}
                                step={ps.type === "float" ? "0.1" : "1"}
                                value={String(val)}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const parsed =
                                    ps.type === "int"
                                      ? parseInt(raw || "0", 10)
                                      : ps.type === "float"
                                      ? parseFloat(raw || "0")
                                      : raw;
                                  onUpdateRuleParam(meta.rule_id, ps.key, parsed);
                                }}
                                className="w-full rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 font-mono text-xs text-zinc-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                              />
                              {isClassField && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {COMMON_TARGET_CLASSES.map((clsOpt) => {
                                    const isActive = activeClasses.includes(clsOpt.id);
                                    return (
                                      <button
                                        key={clsOpt.id}
                                        type="button"
                                        onClick={() => {
                                          if (!isMultiClass) {
                                            onUpdateRuleParam(meta.rule_id, ps.key, clsOpt.id);
                                            return;
                                          }
                                          const nextList = isActive
                                            ? activeClasses.filter((c) => c !== clsOpt.id)
                                            : [...activeClasses, clsOpt.id];
                                          onUpdateRuleParam(meta.rule_id, ps.key, nextList.join(","));
                                        }}
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                                          isActive
                                            ? "bg-indigo-600 text-white"
                                            : "border border-zinc-200 bg-zinc-50 text-zinc-600 hover:border-indigo-300 hover:bg-indigo-50/40"
                                        }`}
                                      >
                                        {clsOpt.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {isRoiField && matchingRois.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {matchingRois.map((r) => (
                                    <button
                                      key={r.id}
                                      type="button"
                                      onClick={() => onUpdateRuleParam(meta.rule_id, ps.key, r.name)}
                                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                        String(val) === r.name
                                          ? "bg-indigo-600 text-white"
                                          : "border border-zinc-200 bg-white text-zinc-600 hover:border-indigo-300"
                                      }`}
                                    >
                                      {r.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {(missingRoi || (isRoiField && matchingRois.length === 0)) && onSelectRoiNode && (
                                <button
                                  type="button"
                                  onClick={onSelectRoiNode}
                                  className="mt-0.5 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                                >
                                  ⚠ 尚未在畫布標記{ps.key === "line_name" ? "越線" : "區域"}，點此前往 Step 4 繪製 →
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {selection.kind === "preflight" && (
          <div>
            {renderHeader(
              <ShieldCheck className="h-4 w-4" />,
              "環境預檢與近期執行紀錄",
              "確認模型、來源、區域與規則皆就緒，或查看歷史結果"
            )}

            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-zinc-200 bg-zinc-50 p-3">
                <span className="font-semibold text-zinc-800">4 項環境健檢</span>
                <button
                  type="button"
                  onClick={() => onRunPreflight(true)}
                  disabled={runningPreflight}
                  className="rounded-full bg-zinc-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
                >
                  {runningPreflight ? "預檢中..." : "立即重新預檢"}
                </button>
              </div>

              {preflight ? (
                <div className="space-y-1.5">
                  {preflight.checks.map((ck) => (
                    <div
                      key={ck.id}
                      className="flex items-start gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2"
                    >
                      {ck.status === "ok" ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : ck.status === "warn" ? (
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <div>
                        <div className="font-semibold text-zinc-800">{ck.label}</div>
                        <div className="text-[11px] text-zinc-500">{ck.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-zinc-200 p-4 text-center text-[11px] text-zinc-400">
                  點擊上方「立即重新預檢」驗證來源與權重路徑。
                </p>
              )}

              {projectRuns.length > 0 && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3">
                  <div className="mb-2 flex items-center gap-1.5 font-bold text-zinc-800">
                    <History className="h-3.5 w-3.5 text-indigo-600" />
                    <span>近期執行紀錄 ({projectRuns.length})</span>
                  </div>
                  <div className="max-h-48 space-y-1.5 overflow-y-auto text-[11px]">
                    {projectRuns.slice(0, 8).map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5"
                      >
                        <div>
                          <span className="font-mono text-zinc-700">
                            {r.started_at.slice(0, 19).replace("T", " ")}
                          </span>
                          <span
                            className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              r.status === "completed"
                                ? "bg-emerald-100 text-emerald-700"
                                : r.status === "failed"
                                ? "bg-rose-100 text-rose-700"
                                : "bg-indigo-100 text-indigo-700"
                            }`}
                          >
                            {r.status}
                          </span>
                        </div>
                        {onOpenBatchRun && (
                          <button
                            type="button"
                            onClick={() => onOpenBatchRun(r.id)}
                            className="flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100"
                          >
                            <LayoutGrid className="h-3 w-3" />
                            <span>檢閱</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
