import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Copy,
  FolderOpen,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Video,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { PathPickerModal } from "../components/PathPickerModal";
import {
  ModelInspectInfo,
  PreflightResponse,
  Project,
  ProjectRuleConfig,
  RoiItem,
  RuleMeta,
} from "../types";

interface ProjectsPageProps {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  onRefreshProjects: () => Promise<void>;
  onStartRun: (projectId: string) => Promise<void>;
}

const DEFAULT_FORM = {
  name: "未命名 YOLO 專案",
  model_path: "yolo11n.pt",
  source_type: "folder" as Project["source_type"],
  source_uri: "",
  conf_threshold: 0.25,
  tracker: "bytetrack.yaml",
};

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onStartRun,
}) => {
  const [rules, setRules] = useState<RuleMeta[]>([]);
  const [ruleErrors, setRuleErrors] = useState<{ file: string; error: string }[]>([]);
  const [rulesDir, setRulesDir] = useState<string>("");

  const [localModels, setLocalModels] = useState<{ name: string; path: string }[]>([]);
  const [presetModels, setPresetModels] = useState<{ name: string; label: string; task: string }[]>([]);

  const [projectSearch, setProjectSearch] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [ruleConfigs, setRuleConfigs] = useState<ProjectRuleConfig[]>([]);
  const [rois, setRois] = useState<RoiItem[]>([]);

  const [modelInfo, setModelInfo] = useState<ModelInspectInfo | null>(null);
  const [inspectingModel, setInspectingModel] = useState(false);

  const [preflight, setPreflight] = useState<PreflightResponse | null>(null);
  const [runningPreflight, setRunningPreflight] = useState(false);
  const [uploadingSource, setUploadingSource] = useState(false);

  const [pickerState, setPickerState] = useState<{
    open: boolean;
    mode: "dir" | "video" | "model";
    title: string;
    initialPath: string;
    target: "model" | "source";
  }>({ open: false, mode: "dir", title: "", initialPath: "", target: "source" });

  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [noticeMsg, setNoticeMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const loadRulesAndModels = async () => {
    try {
      const [rRes, mRes] = await Promise.all([api.listRules(), api.getProjectModels()]);
      setRules(rRes.rules);
      setRuleErrors(rRes.errors);
      setRulesDir(rRes.rules_dir);
      setLocalModels(mRes.local_models);
      setPresetModels(mRes.preset_models);
      if (projects.length === 0 && mRes.local_models.length > 0 && form.model_path === "yolo11n.pt") {
        setForm((prev) => ({ ...prev, model_path: mRes.local_models[0].path }));
      }
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  useEffect(() => {
    loadRulesAndModels();
  }, []);

  useEffect(() => {
    if (selectedProject && !isCreating) {
      setForm({
        name: selectedProject.name,
        model_path: selectedProject.model_path,
        source_type: selectedProject.source_type,
        source_uri: selectedProject.source_uri,
        conf_threshold: selectedProject.conf_threshold,
        tracker: selectedProject.tracker,
      });
      setRuleConfigs(selectedProject.rules || []);
      setRois(selectedProject.rois || []);
      setPreflight(null);
      setModelInfo(null);
      setNoticeMsg("");
      setErrorMsg("");
    }
  }, [selectedProject, isCreating]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.source_uri.toLowerCase().includes(q) ||
        p.model_path.toLowerCase().includes(q)
    );
  }, [projects, projectSearch]);

  const handleInspectModel = async (loadIfMissing = true) => {
    if (!form.model_path.trim()) return;
    setInspectingModel(true);
    setErrorMsg("");
    try {
      const info = await api.inspectModel(form.model_path, loadIfMissing);
      setModelInfo(info);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setInspectingModel(false);
    }
  };

  const handlePreflight = async () => {
    setRunningPreflight(true);
    setErrorMsg("");
    try {
      const res = await api.preflightProject({
        model_path: form.model_path,
        source_type: form.source_type,
        source_uri: form.source_uri,
        rois,
        rules: ruleConfigs,
        load_model: true,
      });
      setPreflight(res);
      if (res.model_meta?.loaded) {
        setModelInfo(res.model_meta);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningPreflight(false);
    }
  };

  const handleUploadVideos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingSource(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await api.uploadProjectSource(files);
      setForm((prev) => ({
        ...prev,
        source_type: res.source_type,
        source_uri: res.source_uri,
      }));
      setNoticeMsg(`已上傳 ${res.file_count} 部影片並自動填入來源路徑`);
      setPreflight(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setUploadingSource(false);
    }
  };

  const toggleRule = (meta: RuleMeta) => {
    const existing = ruleConfigs.find((r) => r.rule_id === meta.rule_id);
    if (existing) {
      setRuleConfigs(
        ruleConfigs.map((r) =>
          r.rule_id === meta.rule_id ? { ...r, enabled: !r.enabled } : r
        )
      );
    } else {
      setRuleConfigs([
        ...ruleConfigs,
        { rule_id: meta.rule_id, enabled: true, params: { ...meta.params } },
      ]);
    }
  };

  const updateRuleParam = (ruleId: string, key: string, value: string | number | boolean) => {
    setRuleConfigs((prev) =>
      prev.map((r) =>
        r.rule_id === ruleId ? { ...r, params: { ...r.params, [key]: value } } : r
      )
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      if (isCreating || !selectedProject) {
        const res = await api.createProject({ ...form, rois, rules: ruleConfigs });
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(res.project.id);
        setNoticeMsg("已建立新專案");
      } else {
        await api.updateProject(selectedProject.id, { ...form, rois, rules: ruleConfigs });
        await onRefreshProjects();
        setNoticeMsg("已儲存專案設定");
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleStart = async () => {
    setStarting(true);
    setErrorMsg("");
    try {
      let pid = selectedProject?.id;
      if (isCreating || !pid) {
        const res = await api.createProject({ ...form, rois, rules: ruleConfigs });
        pid = res.project.id;
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(pid);
      } else {
        await api.updateProject(pid, { ...form, rois, rules: ruleConfigs });
        await onRefreshProjects();
      }
      await onStartRun(pid);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const handleReloadRules = async () => {
    try {
      const res = await api.reloadRules();
      setRules(res.rules);
      setRuleErrors(res.errors);
      setNoticeMsg(`已重新載入 ${res.count} 條規則`);
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  return (
    <div className="grid h-full grid-cols-12 gap-4 bg-slate-50 p-4">
      {/* Left: Project list */}
      <div className="col-span-3 flex flex-col rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">專案清單 ({projects.length})</h2>
          <button
            onClick={() => {
              setIsCreating(true);
              setForm({
                ...DEFAULT_FORM,
                model_path: localModels[0]?.path || "yolo11n.pt",
              });
              setRuleConfigs([]);
              setRois([]);
              setPreflight(null);
              setModelInfo(null);
            }}
            className="flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> 新增專案
          </button>
        </div>

        <div className="relative mb-2.5">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={projectSearch}
            onChange={(e) => setProjectSearch(e.target.value)}
            placeholder="搜尋專案、模型或路徑..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto">
          {filteredProjects.map((p) => {
            const active = !isCreating && p.id === selectedProjectId;
            return (
              <div
                key={p.id}
                onClick={() => {
                  setIsCreating(false);
                  onSelectProject(p.id);
                }}
                className={`cursor-pointer rounded-lg border p-3 transition ${
                  active
                    ? "border-blue-500 bg-blue-50/70 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="truncate font-semibold text-slate-800">{p.name}</span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        const res = await api.duplicateProject(p.id);
                        await onRefreshProjects();
                        onSelectProject(res.project.id);
                      }}
                      className="text-slate-400 hover:text-blue-600"
                      title="複製專案"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteProject(p.id);
                        await onRefreshProjects();
                      }}
                      className="text-slate-400 hover:text-rose-600"
                      title="刪除專案"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-1 truncate text-xs text-slate-500">
                  {p.source_type}: {p.source_uri || "(未設定)"}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-blue-600">
                    啟用規則: {(p.rules || []).filter((r) => r.enabled).length} 條
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                    ROI {(p.rois || []).length}
                  </span>
                </div>
              </div>
            );
          })}
          {filteredProjects.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
              {projects.length === 0
                ? "尚未建立專案，請於右側設定模型、來源與規則後儲存或直接啟動。"
                : "找不到符合條件的專案"}
            </div>
          )}
        </div>
      </div>

      {/* Middle: Project config + Model Inspector + Preflight */}
      <div className="col-span-5 flex flex-col gap-3.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-slate-900">
            {isCreating || !selectedProject ? "建立新專案" : `編輯專案：${selectedProject.name}`}
          </h2>
          <div className="flex gap-2">
            <button
              onClick={handlePreflight}
              disabled={runningPreflight}
              className="flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              {runningPreflight ? "健檢中..." : "一鍵預檢"}
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? "儲存中..." : "儲存"}
            </button>
            <button
              onClick={handleStart}
              disabled={starting}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" /> {starting ? "啟動中..." : "開始即時辨識"}
            </button>
          </div>
        </div>

        {noticeMsg && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
            ✓ {noticeMsg}
          </div>
        )}
        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="space-y-3.5 text-sm">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">專案名稱</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          {/* Model Picker & Inspector */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Package className="h-3.5 w-3.5 text-indigo-600" /> YOLO 模型選擇 (.pt)
              </label>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setPickerState({
                      open: true,
                      mode: "model",
                      title: "瀏覽並選擇本機 YOLO 模型 (.pt)",
                      initialPath: form.model_path,
                      target: "model",
                    })
                  }
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  瀏覽 .pt
                </button>
                <button
                  type="button"
                  onClick={() => handleInspectModel(true)}
                  disabled={inspectingModel}
                  className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                >
                  {inspectingModel ? "讀取中..." : "檢查模型類別"}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2">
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
                    setForm({ ...form, model_path: e.target.value });
                    setModelInfo(null);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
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
                <option value="__custom__">自訂路徑（下方手動輸入）</option>
              </select>

              <input
                value={form.model_path}
                onChange={(e) => {
                  setForm({ ...form, model_path: e.target.value });
                  setModelInfo(null);
                }}
                placeholder="例如 yolo11n.pt 或 C:\path\to\best.pt"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              />
            </div>

            {modelInfo && modelInfo.loaded && (
              <div className="mt-2 rounded-lg border border-indigo-200 bg-white p-2 text-[11px]">
                <div className="mb-1 flex items-center justify-between font-semibold text-indigo-700">
                  <span>
                    已載入 · {modelInfo.task} · {modelInfo.class_count} 個類別
                  </span>
                  {modelInfo.size_mb && <span className="font-mono">{modelInfo.size_mb} MB</span>}
                </div>
                <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
                  {modelInfo.classes.slice(0, 30).map((c) => (
                    <span
                      key={c.id}
                      className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                    >
                      {c.id}:{c.name}
                    </span>
                  ))}
                  {modelInfo.classes.length > 30 && (
                    <span className="text-[10px] text-slate-400">
                      ...等共 {modelInfo.classes.length} 類
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Source Type Cards + Upload + Browser */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <label className="mb-2 block text-xs font-semibold text-slate-700">輸入影像來源</label>
            <div className="mb-2.5 grid grid-cols-4 gap-1.5 text-[11px]">
              {[
                { id: "folder", label: "資料夾批次", icon: <FolderOpen className="h-3.5 w-3.5" /> },
                { id: "video", label: "單一影片", icon: <Video className="h-3.5 w-3.5" /> },
                { id: "webcam", label: "Webcam", icon: <Camera className="h-3.5 w-3.5" /> },
                { id: "rtsp", label: "RTSP 串流", icon: <Video className="h-3.5 w-3.5" /> },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setForm({
                      ...form,
                      source_type: st.id as Project["source_type"],
                      source_uri: st.id === "webcam" && !form.source_uri ? "0" : form.source_uri,
                    });
                    setPreflight(null);
                  }}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 font-semibold transition ${
                    form.source_type === st.id
                      ? "border-blue-500 bg-blue-50 text-blue-700 shadow-xs"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {st.icon} {st.label}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                value={form.source_uri}
                onChange={(e) => {
                  setForm({ ...form, source_uri: e.target.value });
                  setPreflight(null);
                }}
                placeholder={
                  form.source_type === "webcam"
                    ? "0"
                    : form.source_type === "rtsp"
                    ? "rtsp://user:pass@192.168.1.100:554/stream"
                    : "點擊右側「瀏覽」或直接拖曳影片檔至下方"
                }
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
              />
              {(form.source_type === "folder" || form.source_type === "video") && (
                <button
                  type="button"
                  onClick={() =>
                    setPickerState({
                      open: true,
                      mode: form.source_type === "folder" ? "dir" : "video",
                      title:
                        form.source_type === "folder"
                          ? "瀏覽並選擇影片資料夾"
                          : "瀏覽並選擇單一影片檔案",
                      initialPath: form.source_uri,
                      target: "source",
                    })
                  }
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <FolderOpen className="h-3.5 w-3.5" /> 瀏覽
                </button>
              )}
            </div>

            {(form.source_type === "folder" || form.source_type === "video") && (
              <label
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleUploadVideos(e.dataTransfer.files);
                }}
                className="mt-2 flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-[11px] text-slate-600 transition hover:border-blue-400 hover:bg-blue-50/40"
              >
                <Upload className="h-3.5 w-3.5 text-blue-500" />
                <span>
                  {uploadingSource
                    ? "正在上傳影片至伺服器..."
                    : "或直接點擊／拖曳多部影片上傳至此自動建立測試來源"}
                </span>
                <input
                  type="file"
                  accept="video/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleUploadVideos(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                偵測信心門檻 ({form.conf_threshold})
              </label>
              <input
                type="range"
                step="0.05"
                min="0.05"
                max="0.95"
                value={form.conf_threshold}
                onChange={(e) =>
                  setForm({ ...form, conf_threshold: parseFloat(e.target.value) || 0.25 })
                }
                className="w-full accent-blue-600"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">追蹤器 (Tracker)</label>
              <select
                value={form.tracker}
                onChange={(e) => setForm({ ...form, tracker: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="bytetrack.yaml">ByteTrack (推薦・穩定快速)</option>
                <option value="botsort.yaml">BoT-SORT (抗遮擋較佳)</option>
                <option value="none">不追蹤 (僅偵測框)</option>
              </select>
            </div>
          </div>

          {/* Preflight Check Results + Source Frame Preview */}
          {preflight && (
            <div
              className={`rounded-xl border p-3 ${
                preflight.ready
                  ? "border-emerald-200 bg-emerald-50/50"
                  : "border-rose-200 bg-rose-50/50"
              }`}
            >
              <div className="mb-2 flex items-center justify-between text-xs font-bold">
                <span className={preflight.ready ? "text-emerald-800" : "text-rose-800"}>
                  {preflight.ready ? "✓ 環境預檢通過，可立即啟動" : "✗ 預檢發現問題，請先修正"}
                </span>
                {preflight.source_meta.video_count > 0 && (
                  <span className="font-mono text-[11px] text-slate-600">
                    共 {preflight.source_meta.video_count} 部來源
                  </span>
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                {preflight.checks.map((ck) => (
                  <div
                    key={ck.id}
                    className="flex items-start gap-2 rounded-lg border border-white/80 bg-white px-2.5 py-1.5"
                  >
                    {ck.status === "ok" ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : ck.status === "warn" ? (
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    ) : (
                      <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    )}
                    <div>
                      <span className="font-semibold text-slate-800">{ck.label}：</span>
                      <span className="text-slate-600">{ck.detail}</span>
                    </div>
                  </div>
                ))}
              </div>

              {preflight.source_meta.preview_jpeg_b64 && (
                <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-900 p-1.5">
                  <div className="mb-1 flex justify-between px-1 text-[10px] text-slate-300">
                    <span>來源首幀預覽：{preflight.source_meta.sample_files?.[0]}</span>
                    <span>
                      {preflight.source_meta.width}×{preflight.source_meta.height}
                    </span>
                  </div>
                  <img
                    src={`data:image/jpeg;base64,${preflight.source_meta.preview_jpeg_b64}`}
                    alt="Source Preview"
                    className="mx-auto max-h-36 rounded object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Rule Engine Selector */}
      <div className="col-span-4 flex flex-col rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">判斷邏輯規則庫</h2>
            <p className="text-[11px] text-slate-500">自訂腳本目錄：{rulesDir || "rules/"}</p>
          </div>
          <button
            onClick={handleReloadRules}
            className="flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 熱重載 .py
          </button>
        </div>

        {ruleErrors.length > 0 && (
          <div className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
            {ruleErrors.map((err, i) => (
              <div key={i} className="flex items-start gap-1">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {err.file}: {err.error}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
          {rules.map((meta) => {
            const cfg = ruleConfigs.find((r) => r.rule_id === meta.rule_id);
            const enabled = Boolean(cfg?.enabled);
            return (
              <div
                key={meta.rule_id}
                className={`rounded-lg border p-3 transition ${
                  enabled
                    ? "border-blue-400 bg-blue-50/40 shadow-sm"
                    : "border-slate-200 bg-slate-50/60 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="cursor-pointer" onClick={() => toggleRule(meta)}>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2
                        className={`h-4 w-4 ${enabled ? "text-blue-600" : "text-slate-400"}`}
                      />
                      <span className="text-xs font-semibold text-slate-800">{meta.name}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          meta.source === "custom"
                            ? "border-violet-200 bg-violet-50 text-violet-700"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        {meta.source === "custom" ? "自訂 Python" : "內建"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">{meta.description}</p>
                  </div>
                </div>

                {enabled && cfg && meta.param_schema.length > 0 && (
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200 pt-2">
                    {meta.param_schema.map((ps) => {
                      const val = cfg.params[ps.key] ?? ps.default;
                      return (
                        <div key={ps.key}>
                          <label className="mb-0.5 block text-[11px] text-slate-600">{ps.key}</label>
                          {ps.type === "bool" ? (
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                updateRuleParam(meta.rule_id, ps.key, e.target.checked)
                              }
                            />
                          ) : (
                            <input
                              type={ps.type === "int" || ps.type === "float" ? "number" : "text"}
                              step={ps.type === "float" ? "0.05" : "1"}
                              value={String(val)}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const parsed =
                                  ps.type === "int"
                                    ? parseInt(raw || "0", 10)
                                    : ps.type === "float"
                                    ? parseFloat(raw || "0")
                                    : raw;
                                updateRuleParam(meta.rule_id, ps.key, parsed);
                              }}
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* File/Folder Picker Modal */}
      <PathPickerModal
        open={pickerState.open}
        mode={pickerState.mode}
        title={pickerState.title}
        initialPath={pickerState.initialPath}
        onSelect={(selectedPath) => {
          if (pickerState.target === "model") {
            setForm((prev) => ({ ...prev, model_path: selectedPath }));
            setModelInfo(null);
          } else {
            setForm((prev) => ({ ...prev, source_uri: selectedPath }));
          }
          setPreflight(null);
        }}
        onClose={() => setPickerState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  );
};
