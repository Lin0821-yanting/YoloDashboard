import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Cpu,
  FolderOpen,
  HelpCircle,
  History,
  LayoutGrid,
  Package,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Wand2,
  Wrench,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import { PathPickerModal } from "../components/PathPickerModal";
import { PreprocessOpsPanel } from "../components/PreprocessOpsPanel";
import { RoiEditorPanel } from "../components/RoiEditorPanel";
import { RuleEditorModal } from "../components/RuleEditorModal";
import { PROJECT_TEMPLATES, ProjectTemplate } from "../data/projectTemplates";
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

interface ProjectsPageProps {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  onRefreshProjects: () => Promise<void>;
  onStartRun: (projectId: string) => Promise<void>;
  onOpenBatchRun?: (runId: string) => void;
  deviceInfo?: DeviceInfo | null;
}

const PARAM_HINTS: Record<string, string> = {
  target_classes: "要監控的類別 (英文逗號分隔)",
  target_class: "要計數的目標類別",
  primary_class: "主物件類別 (如 person)",
  required_class: "需配戴/存在的物件 (如 helmet)",
  min_conf: "信心度門檻 (0.1~0.95)",
  dwell_seconds: "持續停留幾秒才觸發警報",
  consecutive_frames: "連續出現幾幀防抖觸發",
  min_count: "至少出現幾個物件",
  max_count: "超過此數量即觸發警報",
  min_area: "最小框面積 (過濾遠景雜訊)",
  roi_name: "對應畫布的區域 (ROI) 名稱",
  line_name: "對應畫布的越線線段名稱",
  direction: "越線方向 (both / A_to_B / B_to_A)",
  iou_threshold: "兩物件重疊門檻 (0~1)",
  max_distance_px: "兩物件中心最大距離 (像素, 0不限)",
  anchor: "位置基準點 (center / bottom)",
};

const DEFAULT_FORM = {
  name: "未命名 YOLO 專案",
  model_path: "yolo11n.pt",
  source_type: "folder" as Project["source_type"],
  source_uri: "",
  conf_threshold: 0.25,
  tracker: "bytetrack.yaml",
  imgsz: 640,
  frame_stride: 1,
};

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onStartRun,
  onOpenBatchRun,
  deviceInfo,
}) => {
  const [uiMode, setUiMode] = useState<"pro" | "wizard">(projects.length === 0 ? "wizard" : "pro");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("roi_intrusion");
  const [showFlowGuide, setShowFlowGuide] = useState<boolean>(false);
  const [showAdvancedParams, setShowAdvancedParams] = useState<boolean>(false);

  const [rules, setRules] = useState<RuleMeta[]>([]);
  const [ruleErrors, setRuleErrors] = useState<{ file: string; error: string }[]>([]);
  const [rulesDir, setRulesDir] = useState<string>("");

  const [localModels, setLocalModels] = useState<{ name: string; path: string }[]>([]);
  const [presetModels, setPresetModels] = useState<{ name: string; label: string; task: string }[]>([]);

  const [projectSearch, setProjectSearch] = useState("");
  const [isCreating, setIsCreating] = useState(projects.length === 0);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [ruleConfigs, setRuleConfigs] = useState<ProjectRuleConfig[]>(
    PROJECT_TEMPLATES[0].rules
  );
  const [rois, setRois] = useState<RoiItem[]>(PROJECT_TEMPLATES[0].defaultRois);
  const [preprocessOps, setPreprocessOps] = useState<ImageOpInstance[]>([]);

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
  const [creatingDemo, setCreatingDemo] = useState(false);
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
  const [projectRuns, setProjectRuns] = useState<RunRecord[]>([]);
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
        imgsz: selectedProject.imgsz ?? 640,
        frame_stride: selectedProject.frame_stride ?? 1,
      });
      setRuleConfigs(selectedProject.rules || []);
      setRois(selectedProject.rois || []);
      setPreprocessOps(selectedProject.preprocess_ops || []);
      setPreflight(null);
      setModelInfo(null);
      setNoticeMsg("");
      setErrorMsg("");
      api
        .listRuns(selectedProject.id)
        .then((r) => setProjectRuns(r.runs))
        .catch(() => setProjectRuns([]));
    }
  }, [selectedProject, isCreating]);

  const handleCreateDemo = async () => {
    setCreatingDemo(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await api.createDemoProject();
      await onRefreshProjects();
      setIsCreating(false);
      onSelectProject(res.project.id);
      setUiMode("pro");
      setNoticeMsg("已建立「入門範例專案」並生成測試影片，可直接點「一鍵預檢」或「開始即時辨識」！");
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingDemo(false);
    }
  };

  const applyClassToEnabledRule = (clsName: string) => {
    const enabledIdx = ruleConfigs.findIndex((r) => r.enabled);
    if (enabledIdx === -1) {
      setNoticeMsg(`模型支援類別「${clsName}」（請先在右側勾選一條規則即可套用）`);
      return;
    }
    const target = ruleConfigs[enabledIdx];
    const key = ["target_classes", "target_class", "primary_class"].find(
      (k) => k in target.params
    );
    if (!key) {
      setNoticeMsg(`已複製類別名稱：${clsName}`);
      return;
    }
    updateRuleParam(target.rule_id, key, clsName);
    setNoticeMsg(`已將目標類別「${clsName}」套用至規則 ${target.rule_id}`);
  };

  const applyTemplate = (tpl: ProjectTemplate, keepSource = true) => {
    setSelectedTemplateId(tpl.id);
    setForm((prev) => ({
      ...prev,
      name: isCreating || !selectedProject ? tpl.title : prev.name,
      model_path: localModels[0]?.path || tpl.recommendedModel,
      conf_threshold: tpl.confThreshold,
      tracker: tpl.tracker,
      source_uri: keepSource ? prev.source_uri : "",
    }));
    setRois(tpl.defaultRois.map((r) => ({ ...r, points: r.points.map((p) => [...p] as [number, number]) })));
    setRuleConfigs(tpl.rules.map((r) => ({ ...r, params: { ...r.params } })));
    setPreprocessOps([]);
    setPreflight(null);
    setNoticeMsg(`已套用「${tpl.title}」範本設定`);
  };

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

  const handlePreflight = async (loadModel = true) => {
    setRunningPreflight(true);
    setErrorMsg("");
    try {
      const res = await api.preflightProject({
        model_path: form.model_path,
        source_type: form.source_type,
        source_uri: form.source_uri,
        rois,
        rules: ruleConfigs,
        preprocess_ops: preprocessOps,
        load_model: loadModel,
      });
      setPreflight(res);
      if (res.model_meta?.loaded) {
        setModelInfo(res.model_meta);
      }
      return res;
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
      return null;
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
        const res = await api.createProject({
          ...form,
          rois,
          rules: ruleConfigs,
          preprocess_ops: preprocessOps,
        });
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(res.project.id);
        setNoticeMsg("已建立新專案");
      } else {
        await api.updateProject(selectedProject.id, {
          ...form,
          rois,
          rules: ruleConfigs,
          preprocess_ops: preprocessOps,
        });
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
        const res = await api.createProject({
          ...form,
          rois,
          rules: ruleConfigs,
          preprocess_ops: preprocessOps,
        });
        pid = res.project.id;
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(pid);
      } else {
        await api.updateProject(pid, {
          ...form,
          rois,
          rules: ruleConfigs,
          preprocess_ops: preprocessOps,
        });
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

  const currentTemplate = PROJECT_TEMPLATES.find((t) => t.id === selectedTemplateId) || PROJECT_TEMPLATES[0];

  return (
    <div className="flex h-full flex-col gap-3.5 p-4">
      {/* Top Mode & Quick Actions Ribbon */}
      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="inline-flex rounded-full border border-zinc-200/80 bg-zinc-100/80 p-0.5 text-xs">
            <button
              onClick={() => {
                setUiMode("wizard");
                setIsCreating(true);
                setWizardStep(1);
              }}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition ${
                uiMode === "wizard"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Wand2 className="h-3.5 w-3.5 text-indigo-600" /> 引導精靈
            </button>
            <button
              onClick={() => setUiMode("pro")}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold transition ${
                uiMode === "pro"
                  ? "bg-white text-zinc-900 shadow-xs"
                  : "text-zinc-500 hover:text-zinc-900"
              }`}
            >
              <Wrench className="h-3.5 w-3.5 text-indigo-600" /> 專家模式
            </button>
          </div>
          <span className="hidden text-xs text-zinc-500 lg:inline">
            {uiMode === "wizard"
              ? "3 步驟設定場景、圈選監控區並啟動"
              : "多專案管理、模型檢查、ROI 與邏輯調校"}
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setShowFlowGuide((v) => !v)}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-medium transition ${
              showFlowGuide
                ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
            }`}
          >
            <HelpCircle className="h-3.5 w-3.5 text-indigo-600" />
            <span>運作原理</span>
          </button>

          <button
            type="button"
            onClick={handleCreateDemo}
            disabled={creatingDemo}
            className="flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-500/10 px-3 py-1.5 font-semibold text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-50"
            title="自動產生含真實人物的測試影片，5 秒體驗警報觸發流程"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>{creatingDemo ? "建立中..." : "一鍵範例體驗"}</span>
          </button>

          <select
            value=""
            onChange={(e) => {
              const tpl = PROJECT_TEMPLATES.find((t) => t.id === e.target.value);
              if (tpl) applyTemplate(tpl, true);
            }}
            className="rounded-full border border-zinc-200 bg-zinc-50/90 px-3 py-1.5 text-xs font-medium text-zinc-700 transition focus:border-indigo-400 focus:bg-white focus:outline-none"
          >
            <option value="" disabled>
              套用場景範本...
            </option>
            {PROJECT_TEMPLATES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({t.badge})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Collapsible 30s Workflow Guide */}
      {showFlowGuide && (
        <div className="studio-panel border-indigo-200/70 bg-gradient-to-r from-indigo-50/60 via-white to-white p-4 text-xs">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-bold text-zinc-900">
              30 秒看懂核心架構：YOLO 偵測 × ROI 區域 × 規則邏輯 × 事件檢閱
            </span>
            <button
              onClick={() => setShowFlowGuide(false)}
              className="rounded-full px-2.5 py-0.5 text-[11px] font-medium text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800"
            >
              收合
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3">
              <div className="font-bold text-zinc-900">1. AI 偵測（找物件）</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
                在每幀找出目標物件（如 <code>person</code>）並維持追蹤 ID，目前推論裝置為{" "}
                <code>{deviceInfo?.device_name || "CPU"}</code>。
              </p>
            </div>
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3">
              <div className="font-bold text-zinc-900">2. ROI / 越線（設範圍）</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
                於畫布框出禁區 <code>zone_a</code> 或越線 <code>line_1</code>，聚焦真正需要監視的畫面位置。
              </p>
            </div>
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3">
              <div className="font-bold text-zinc-900">3. 規則邏輯（設條件）</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
                指定如「進入禁區超過 1.5 秒」才發警報，可隨時微調參數或編寫自訂 <code>.py</code> 規則。
              </p>
            </div>
            <div className="rounded-xl border border-zinc-200/80 bg-white p-3">
              <div className="font-bold text-zinc-900">4. 本機保存與快速檢閱</div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
                全部存於本機 <code>YoloDashboard/data/</code>，結束後在「結果檢閱台」一鍵過濾異常並跳播精華片段。
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main Body */}
      {uiMode === "wizard" ? (
        <div className="studio-panel flex flex-1 flex-col gap-3 overflow-hidden p-5">
          {/* Wizard Stepper */}
          <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
            <div className="flex items-center gap-2 text-xs">
              {[
                { step: 1, label: "1. 選擇場景" },
                { step: 2, label: "2. 影片與模型" },
                { step: 3, label: "3. 框選區域與啟動" },
              ].map((s) => (
                <button
                  key={s.step}
                  onClick={() => {
                    if (s.step === 3) handlePreflight(true);
                    setWizardStep(s.step as 1 | 2 | 3);
                  }}
                  className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-semibold transition ${
                    wizardStep === s.step
                      ? "bg-zinc-900 text-white shadow-xs"
                      : wizardStep > s.step
                      ? "border border-emerald-200 bg-emerald-500/10 text-emerald-700"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {projects.length > 0 && (
              <button
                onClick={() => {
                  setIsCreating(false);
                  setUiMode("pro");
                }}
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                返回專家模式 ({projects.length}) →
              </button>
            )}
          </div>

          {noticeMsg && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
              ✓ {noticeMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {errorMsg}
            </div>
          )}

          {/* Wizard Step 1: Scenario Templates */}
          {wizardStep === 1 && (
            <div className="flex flex-1 flex-col justify-between gap-4 overflow-y-auto">
              <div>
                <h2 className="mb-1 text-base font-bold text-slate-900">
                  你想用 YOLO 解決什麼問題？
                </h2>
                <p className="mb-4 text-xs text-slate-500">
                  點選下方最適合的場景，系統會自動幫你配好判斷邏輯與建議參數，之後隨時可以微調。
                </p>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {PROJECT_TEMPLATES.map((tpl) => {
                    const active = selectedTemplateId === tpl.id;
                    return (
                      <div
                        key={tpl.id}
                        onClick={() => applyTemplate(tpl, true)}
                        className={`cursor-pointer rounded-xl border p-4 transition hover:shadow-md ${
                          active
                            ? "border-blue-500 bg-blue-50/50 ring-2 ring-blue-200"
                            : "border-slate-200 bg-white hover:border-blue-300"
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between">
                          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-[10px] font-bold text-blue-700">
                            {tpl.badge}
                          </span>
                          {active && <CheckCircle2 className="h-4 w-4 text-blue-600" />}
                        </div>
                        <h3 className="text-sm font-bold text-slate-900">{tpl.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-slate-500">{tpl.subtitle}</p>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 max-w-md">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    幫這個專案取個名字
                  </label>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end border-t border-slate-100 pt-3">
                <button
                  onClick={() => setWizardStep(2)}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                >
                  下一步：選擇影像與模型 <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Wizard Step 2: Source + Model */}
          {wizardStep === 2 && (
            <div className="flex flex-1 flex-col justify-between gap-4 overflow-y-auto">
              <div className="grid grid-cols-12 gap-5">
                {/* Left: Video / Camera */}
                <div className="col-span-7 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <h3 className="text-sm font-bold text-slate-900">A. 選擇要辨識的影片或攝影機</h3>

                  <label
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleUploadVideos(e.dataTransfer.files);
                    }}
                    className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-blue-300 bg-white px-4 py-6 text-center transition hover:border-blue-500 hover:bg-blue-50/30"
                  >
                    <Upload className="mb-2 h-7 w-7 text-blue-500" />
                    <span className="text-xs font-bold text-slate-800">
                      {uploadingSource
                        ? "正在上傳影片..."
                        : "最簡單方式：點擊或拖曳多部影片直接上傳"}
                    </span>
                    <span className="mt-1 text-[11px] text-slate-400">
                      支援 MP4 / AVI / MOV / MKV，系統會自動建立批次資料夾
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

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setForm({ ...form, source_type: "folder" });
                        setPickerState({
                          open: true,
                          mode: "dir",
                          title: "選擇電腦中的影片資料夾",
                          initialPath: form.source_uri,
                          target: "source",
                        });
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white py-2 font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <FolderOpen className="h-4 w-4 text-amber-500" /> 瀏覽資料夾
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setForm({ ...form, source_type: "video" });
                        setPickerState({
                          open: true,
                          mode: "video",
                          title: "選擇單一影片檔案",
                          initialPath: form.source_uri,
                          target: "source",
                        });
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white py-2 font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Video className="h-4 w-4 text-blue-500" /> 選單一影片
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, source_type: "webcam", source_uri: "0" })}
                      className={`flex items-center justify-center gap-1.5 rounded-lg border py-2 font-medium ${
                        form.source_type === "webcam"
                          ? "border-blue-500 bg-blue-50 text-blue-700"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Camera className="h-4 w-4 text-emerald-600" /> 本機 Webcam
                    </button>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">
                      目前來源 ({form.source_type})
                    </label>
                    <input
                      value={form.source_uri}
                      onChange={(e) => setForm({ ...form, source_uri: e.target.value })}
                      placeholder="上方上傳或瀏覽後會自動填入，亦可輸入 rtsp://..."
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800"
                    />
                  </div>
                </div>

                {/* Right: Plain-Language Model Selector */}
                <div className="col-span-5 space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <h3 className="text-sm font-bold text-slate-900">B. 選擇 AI 辨識模型</h3>
                  <p className="text-[11px] text-slate-500">
                    不確定選哪個？建議從「極速輕量」開始，效果不夠準再改「高精度」。
                  </p>

                  <div className="space-y-2 text-xs">
                    {[
                      { path: "yolo11n.pt", title: "極速輕量 (yolo11n.pt)", desc: "CPU 也能順暢預覽，最快" },
                      { path: "yolo11s.pt", title: "均衡推薦 (yolo11s.pt)", desc: "速度與準確度兼顧" },
                      { path: "yolo11m.pt", title: "高精度 (yolo11m.pt)", desc: "適合遠景或小目標" },
                      ...localModels.slice(0, 2).map((m) => ({
                        path: m.path,
                        title: `本機權重 (${m.name})`,
                        desc: m.path,
                      })),
                    ].map((opt) => (
                      <div
                        key={opt.path}
                        onClick={() => setForm({ ...form, model_path: opt.path })}
                        className={`cursor-pointer rounded-lg border p-2.5 transition ${
                          form.model_path === opt.path
                            ? "border-blue-500 bg-blue-50/70"
                            : "border-slate-200 bg-white hover:border-blue-300"
                        }`}
                      >
                        <div className="font-semibold text-slate-800">{opt.title}</div>
                        <div className="truncate text-[11px] text-slate-500">{opt.desc}</div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setPickerState({
                        open: true,
                        mode: "model",
                        title: "選擇其他本機 .pt 模型",
                        initialPath: form.model_path,
                        target: "model",
                      })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    瀏覽其他 .pt 模型檔...
                  </button>

                  {/* Novice Speed Preset Selector */}
                  <div className="border-t border-slate-200 pt-2.5">
                    <div className="mb-1.5 flex items-center justify-between text-xs font-bold text-slate-800">
                      <span>C. 執行速度模式</span>
                      {!deviceInfo?.cuda_available && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                          筆電 CPU 建議選快速
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                      {[
                        {
                          label: "極速篩片",
                          sub: "320px · 跳幀3x",
                          imgsz: 320,
                          stride: 3,
                        },
                        {
                          label: "快速均衡",
                          sub: "480px · 跳幀2x",
                          imgsz: 480,
                          stride: 2,
                        },
                        {
                          label: "標準精度",
                          sub: "640px · 不跳幀",
                          imgsz: 640,
                          stride: 1,
                        },
                      ].map((preset) => {
                        const active =
                          form.imgsz === preset.imgsz && form.frame_stride === preset.stride;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setForm({
                                ...form,
                                imgsz: preset.imgsz,
                                frame_stride: preset.stride,
                              })
                            }
                            className={`rounded-lg border p-2 text-left transition ${
                              active
                                ? "border-blue-500 bg-blue-50 text-blue-800"
                                : "border-slate-200 bg-white text-slate-700 hover:border-blue-300"
                            }`}
                          >
                            <div className="font-bold">{preset.label}</div>
                            <div className="text-[10px] text-slate-500">{preset.sub}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex justify-between border-t border-slate-100 pt-3">
                <button
                  onClick={() => setWizardStep(1)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> 上一步
                </button>
                <button
                  onClick={async () => {
                    setWizardStep(3);
                    await handlePreflight(true);
                  }}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
                >
                  下一步：預檢與畫區域 <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Wizard Step 3: Preflight + Visual ROI Drawing + Launch */}
          {wizardStep === 3 && (
            <div className="flex flex-1 flex-col justify-between gap-4 overflow-y-auto">
              <div className="grid grid-cols-12 gap-4">
                <div className="col-span-7">
                  <RoiEditorPanel
                    previewBase64={preflight?.source_meta.preview_jpeg_b64}
                    width={preflight?.source_meta.width || 640}
                    height={preflight?.source_meta.height || 360}
                    rois={rois}
                    onChangeRois={setRois}
                    defaultRoiName={currentTemplate.suggestedRoi?.name || "zone_a"}
                    onFetchPreview={() => handlePreflight(true)}
                    fetchingPreview={runningPreflight}
                  />
                </div>

                <div className="col-span-5 flex flex-col gap-3">
                  {/* Preflight Summary */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800">自動開跑健檢</span>
                      <button
                        onClick={() => handlePreflight(true)}
                        disabled={runningPreflight}
                        className="text-[11px] font-medium text-blue-600 hover:underline"
                      >
                        {runningPreflight ? "檢查中..." : "重新檢查"}
                      </button>
                    </div>
                    {preflight ? (
                      <div className="space-y-1.5 text-xs">
                        {preflight.checks.map((ck) => (
                          <div
                            key={ck.id}
                            className="flex items-start gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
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
                    ) : (
                      <p className="text-xs text-slate-400">正在執行環境檢查...</p>
                    )}
                  </div>

                  {/* Simple Parameter Tuning */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                    <h4 className="mb-2 font-bold text-slate-800">
                      規則參數快速微調（{currentTemplate.title}）
                    </h4>
                    {ruleConfigs.filter((r) => r.enabled).length === 0 ? (
                      <p className="text-slate-500">目前為純偵測模式，無須設定額外警報條件。</p>
                    ) : (
                      <div className="space-y-2.5">
                        {ruleConfigs
                          .filter((r) => r.enabled)
                          .map((cfg) => (
                            <div key={cfg.rule_id} className="grid grid-cols-2 gap-2">
                              {Object.entries(cfg.params).map(([k, v]) => (
                                <div key={k}>
                                  <label className="mb-0.5 block text-[11px] text-slate-600">
                                    {k}
                                  </label>
                                  <input
                                    type={typeof v === "number" ? "number" : "text"}
                                    step={k.includes("conf") || k.includes("sec") || k.includes("iou") ? "0.1" : "1"}
                                    value={String(v)}
                                    onChange={(e) =>
                                      updateRuleParam(
                                        cfg.rule_id,
                                        k,
                                        typeof v === "number"
                                          ? parseFloat(e.target.value || "0")
                                          : e.target.value
                                      )
                                    }
                                    className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                                  />
                                </div>
                              ))}
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-between border-t border-slate-100 pt-3">
                <button
                  onClick={() => setWizardStep(2)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> 上一步
                </button>
                <div className="flex gap-2">
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Save className="h-3.5 w-3.5" /> {saving ? "儲存中..." : "僅儲存專案"}
                  </button>
                  <button
                    onClick={handleStart}
                    disabled={starting}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" />{" "}
                    {starting ? "啟動中..." : "儲存並開始即時辨識"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Pro Workbench (3-column) */
        <div className="grid flex-1 grid-cols-12 gap-4 overflow-hidden">
          {/* Left: Project list */}
          <div className="studio-panel col-span-3 flex flex-col overflow-hidden p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-bold tracking-tight text-zinc-900">
                場景專案 ({projects.length})
              </h2>
              <button
                onClick={() => {
                  setIsCreating(true);
                  setForm({
                    ...DEFAULT_FORM,
                    model_path: localModels[0]?.path || "yolo11n.pt",
                  });
                  setRuleConfigs([]);
                  setRois([]);
                  setPreprocessOps([]);
                  setPreflight(null);
                  setModelInfo(null);
                }}
                className="flex items-center gap-1 rounded-full bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-zinc-800"
              >
                <Plus className="h-3.5 w-3.5" /> 新增
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                value={projectSearch}
                onChange={(e) => setProjectSearch(e.target.value)}
                placeholder="搜尋場景、模型或路徑..."
                className="w-full rounded-full border border-zinc-200/80 bg-zinc-50/80 py-1.5 pl-8 pr-3 text-xs text-zinc-800 transition focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
              {filteredProjects.map((p) => {
                const active = !isCreating && p.id === selectedProjectId;
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setIsCreating(false);
                      onSelectProject(p.id);
                    }}
                    className={`cursor-pointer rounded-xl border p-3 transition ${
                      active
                        ? "border-indigo-500/80 bg-indigo-50/50 shadow-xs"
                        : "border-zinc-200/70 bg-white hover:border-zinc-300 hover:bg-zinc-50/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate font-semibold text-zinc-900">{p.name}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            const res = await api.duplicateProject(p.id);
                            await onRefreshProjects();
                            onSelectProject(res.project.id);
                          }}
                          className="text-zinc-400 hover:text-indigo-600"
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
                          className="text-zinc-400 hover:text-rose-600"
                          title="刪除專案"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-zinc-400">
                      {p.source_type}: {p.source_uri || "(未設定)"}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1 text-[11px]">
                      <span className="font-semibold text-indigo-600">
                        {(p.rules || []).filter((r) => r.enabled).length} 規則 · {(p.rois || []).length} ROI
                      </span>
                      <span
                        className="max-w-[110px] truncate rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] text-zinc-600"
                        title={p.model_path}
                      >
                        {p.model_path.split(/[\\/]/).pop()}
                      </span>
                    </div>
                  </div>
                );
              })}
              {filteredProjects.length === 0 && (
                <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 p-6 text-center text-xs text-zinc-500">
                  {projects.length === 0
                    ? "尚未建立專案，可切換「引導精靈」快速建立。"
                    : "找不到符合條件的專案"}
                </div>
              )}
            </div>
          </div>

          {/* Middle: Project config + Model Inspector + Inline ROI Editor + Preflight */}
          <div className="studio-panel col-span-5 flex flex-col gap-3.5 overflow-y-auto p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 pb-3">
              <h2 className="text-sm font-bold tracking-tight text-zinc-900">
                {isCreating || !selectedProject ? "新建監控場景" : selectedProject.name}
              </h2>
              <div className="flex gap-2">
                <button
                  onClick={() => handlePreflight(true)}
                  disabled={runningPreflight}
                  className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                  <span>{runningPreflight ? "預檢中..." : "預檢"}</span>
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? "儲存..." : "儲存"}</span>
                </button>
                <button
                  onClick={handleStart}
                  disabled={starting}
                  className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{starting ? "啟動中..." : "開始辨識"}</span>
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
                        已載入 · {modelInfo.task} · {modelInfo.class_count} 個類別（點擊可填入規則）
                      </span>
                      {modelInfo.size_mb && <span className="font-mono">{modelInfo.size_mb} MB</span>}
                    </div>
                    <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
                      {modelInfo.classes.slice(0, 40).map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => applyClassToEnabledRule(c.name)}
                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700"
                          title={`點擊將 "${c.name}" 套用到啟用的規則`}
                        >
                          {c.id}:{c.name}
                        </button>
                      ))}
                      {modelInfo.classes.length > 40 && (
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

              {/* Collapsible Technical Inference & Speed Parameters */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70">
                <button
                  type="button"
                  onClick={() => setShowAdvancedParams((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-xs text-slate-700 hover:bg-slate-100/70"
                >
                  <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <Sliders className="h-3.5 w-3.5 text-blue-600" />
                    進階辨識與提速參數
                  </span>
                  <span className="flex items-center gap-2 font-mono text-[11px] text-slate-500">
                    門檻 {form.conf_threshold} ·{" "}
                    {form.tracker === "none"
                      ? "不追蹤"
                      : form.tracker.replace(".yaml", "")}{" "}
                    · {form.imgsz}px · 跳幀 {form.frame_stride}x
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${
                        showAdvancedParams ? "rotate-180" : ""
                      }`}
                    />
                  </span>
                </button>

                {showAdvancedParams && (
                  <div className="space-y-3 border-t border-slate-200 bg-white p-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label
                          className="mb-1 block text-xs font-medium text-slate-700"
                          title="信心低於此門檻的框會被濾掉；誤判太多可調高，漏抓可調低"
                        >
                          信心門檻 ({form.conf_threshold}) · 濾除不確定物件
                        </label>
                        <input
                          type="range"
                          step="0.05"
                          min="0.05"
                          max="0.95"
                          value={form.conf_threshold}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              conf_threshold: parseFloat(e.target.value) || 0.25,
                            })
                          }
                          className="w-full accent-blue-600"
                        />
                      </div>
                      <div>
                        <label
                          className="mb-1 block text-xs font-medium text-slate-700"
                          title="為移動中的同一個人/車維持固定 ID，ROI 停留時間與越線規則需要開啟追蹤"
                        >
                          物件追蹤器 (維持跨幀編號)
                        </label>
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

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          推論解析度 (imgsz · 愈小愈快)
                        </label>
                        <select
                          value={form.imgsz}
                          onChange={(e) => setForm({ ...form, imgsz: Number(e.target.value) })}
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value={320}>320 px (CPU 最快・約 3~4x 加速)</option>
                          <option value={480}>480 px (平衡速度與小物件)</option>
                          <option value={640}>640 px (標準預設精度)</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          跳幀加速 (每幾幀執行 1 次 AI)
                        </label>
                        <select
                          value={form.frame_stride}
                          onChange={(e) =>
                            setForm({ ...form, frame_stride: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value={1}>每 1 幀辨識 (不跳幀・最高精度)</option>
                          <option value={2}>每 2 幀辨識 1 次 (2x 加速)</option>
                          <option value={3}>每 3 幀辨識 1 次 (3x 加速)</option>
                          <option value={5}>每 5 幀辨識 1 次 (5x 加速・極速篩片)</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Video Frame Preprocessing Pipeline */}
              <PreprocessOpsPanel
                ops={preprocessOps}
                onChangeOps={setPreprocessOps}
                rawPreviewB64={preflight?.source_meta.raw_preview_jpeg_b64}
                processedPreviewB64={preflight?.source_meta.preview_jpeg_b64}
                onPreview={() => handlePreflight(false)}
                previewLoading={runningPreflight}
                hasSource={Boolean(form.source_uri.trim())}
              />

              {/* Inline Visual ROI & Line Drawing Panel */}
              <RoiEditorPanel
                previewBase64={preflight?.source_meta.preview_jpeg_b64}
                width={preflight?.source_meta.width || 640}
                height={preflight?.source_meta.height || 360}
                rois={rois}
                onChangeRois={setRois}
                onFetchPreview={() => handlePreflight(false)}
                fetchingPreview={runningPreflight}
              />

              {/* Preflight Check Results */}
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
                </div>
              )}
              {/* Recent Runs Launchpad */}
              {!isCreating && projectRuns.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <History className="h-3.5 w-3.5 text-blue-600" />
                    近期執行紀錄 ({projectRuns.length})
                  </div>
                  <div className="max-h-32 space-y-1.5 overflow-y-auto text-[11px]">
                    {projectRuns.slice(0, 5).map((r) => (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                      >
                        <div>
                          <span className="font-mono text-slate-700">
                            {r.started_at.slice(0, 19).replace("T", " ")}
                          </span>
                          <span
                            className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              r.status === "completed"
                                ? "bg-emerald-100 text-emerald-700"
                                : r.status === "failed"
                                ? "bg-rose-100 text-rose-700"
                                : "bg-blue-100 text-blue-700"
                            }`}
                          >
                            {r.status}
                          </span>
                        </div>
                        {onOpenBatchRun && (
                          <button
                            type="button"
                            onClick={() => onOpenBatchRun(r.id)}
                            className="flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-700 hover:bg-blue-100"
                          >
                            <LayoutGrid className="h-3 w-3" /> 查看批次牆
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Rule Engine Selector */}
          <div className="studio-panel col-span-4 flex flex-col overflow-hidden p-4">
            <div className="mb-3 flex items-center justify-between border-b border-zinc-100 pb-2.5">
              <div>
                <h2 className="text-sm font-bold tracking-tight text-zinc-900">判斷規則庫</h2>
                <p className="font-mono text-[11px] text-zinc-400">{rulesDir || "rules/"}</p>
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => setRuleEditorOpen(true)}
                  className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50"
                >
                  <Code2 className="h-3.5 w-3.5 text-indigo-600" /> 編輯 .py
                </button>
                <button
                  onClick={handleReloadRules}
                  className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 transition hover:bg-zinc-50"
                >
                  <RefreshCw className="h-3.5 w-3.5 text-indigo-600" /> 重載
                </button>
              </div>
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
                              <label
                                className="mb-0.5 block text-[11px] font-medium text-slate-700"
                                title={PARAM_HINTS[ps.key] || ps.key}
                              >
                                {ps.key}
                              </label>
                              {PARAM_HINTS[ps.key] && (
                                <p className="mb-1 text-[10px] text-slate-400">
                                  {PARAM_HINTS[ps.key]}
                                </p>
                              )}
                              {ps.type === "bool" ? (
                                <input
                                  type="checkbox"
                                  checked={Boolean(val)}
                                  onChange={(e) =>
                                    updateRuleParam(meta.rule_id, ps.key, e.target.checked)
                                  }
                                />
                              ) : ps.key === "direction" ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    updateRuleParam(meta.rule_id, ps.key, e.target.value)
                                  }
                                  className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                                >
                                  <option value="both">雙向同時計數：進入 (A → B) ＋ 離開 (B → A)</option>
                                  <option value="A_to_B">僅計進入 (A → B)</option>
                                  <option value="B_to_A">僅計離開 (B → A)</option>
                                </select>
                              ) : ps.key === "anchor" ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    updateRuleParam(meta.rule_id, ps.key, e.target.value)
                                  }
                                  className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                                >
                                  <option value="center">中心點 (center)</option>
                                  <option value="bottom">腳底點 (bottom)</option>
                                </select>
                              ) : (
                                <>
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
                                  {(ps.key === "roi_name" || ps.key === "line_name") &&
                                    rois.length > 0 && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {rois.map((r) => (
                                          <button
                                            key={r.id}
                                            type="button"
                                            onClick={() =>
                                              updateRuleParam(meta.rule_id, ps.key, r.name)
                                            }
                                            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                              String(val) === r.name
                                                ? "bg-blue-600 text-white"
                                                : "bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-700"
                                            }`}
                                          >
                                            {r.name}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                </>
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
        </div>
      )}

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

      {/* Online Custom Python Rule Editor Modal */}
      <RuleEditorModal
        open={ruleEditorOpen}
        onClose={() => setRuleEditorOpen(false)}
        onSaved={loadRulesAndModels}
      />
    </div>
  );
};
