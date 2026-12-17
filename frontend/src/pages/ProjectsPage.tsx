import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronDown,
  Copy,
  Cpu,
  FolderKanban,
  GripHorizontal,
  Layers,
  Pentagon,
  Play,
  Plus,
  Rocket,
  Save,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { PathPickerModal } from "../components/PathPickerModal";
import { RuleEditorModal } from "../components/RuleEditorModal";
import { WorkflowFormState, WorkflowInspector } from "../components/WorkflowInspector";
import { WorkflowPalette } from "../components/WorkflowPalette";
import { PaletteBlock, WorkflowNodeSelection } from "../components/WorkflowTypes";
import { PROJECT_TEMPLATES, ProjectTemplate } from "../data/projectTemplates";
import {
  DeviceInfo,
  ImageOpCatalogItem,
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
  initialTemplate?: ProjectTemplate | null;
  onConsumeInitialTemplate?: () => void;
}

const DEFAULT_FORM: WorkflowFormState = {
  name: "未命名 YOLO 流程",
  model_path: "yolo11n.pt",
  source_type: "folder",
  source_uri: "",
  conf_threshold: 0.25,
  tracker: "bytetrack.yaml",
  imgsz: 640,
  frame_stride: 1,
};

function summarizeRuleParams(params: Record<string, string | number | boolean>): string {
  const parts: string[] = [];
  if (params.roi_name) parts.push(`區域 ${params.roi_name}`);
  if (params.line_name) parts.push(`越線 ${params.line_name}`);
  if (params.dwell_seconds !== undefined) parts.push(`停留 ≥ ${params.dwell_seconds}s`);
  if (params.abandon_seconds !== undefined) parts.push(`留置 ≥ ${params.abandon_seconds}s`);
  if (params.direction !== undefined) {
    const dirMap: Record<string, string> = {
      both: "雙向進出",
      A_to_B: "進入 (A→B)",
      B_to_A: "離開 (B→A)",
    };
    parts.push(dirMap[String(params.direction)] || String(params.direction));
  }
  if (params.target_classes) parts.push(`類別 ${params.target_classes}`);
  if (params.consecutive_frames !== undefined) parts.push(`連續 ${params.consecutive_frames} 幀`);
  return parts.slice(0, 4).join(" · ") || "點擊右側微調參數";
}

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  onRefreshProjects,
  onStartRun,
  onOpenBatchRun,
  deviceInfo,
  initialTemplate,
  onConsumeInitialTemplate,
}) => {
  const [opsCatalog, setOpsCatalog] = useState<ImageOpCatalogItem[]>([]);
  const [rules, setRules] = useState<RuleMeta[]>([]);
  const [localModels, setLocalModels] = useState<{ name: string; path: string }[]>([]);
  const [presetModels, setPresetModels] = useState<{ name: string; label: string; task: string }[]>([]);

  const [isCreating, setIsCreating] = useState(projects.length === 0);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [form, setForm] = useState<WorkflowFormState>(DEFAULT_FORM);
  const [preprocessOps, setPreprocessOps] = useState<ImageOpInstance[]>([]);
  const [rois, setRois] = useState<RoiItem[]>(PROJECT_TEMPLATES[0].defaultRois);
  const [ruleConfigs, setRuleConfigs] = useState<ProjectRuleConfig[]>(
    PROJECT_TEMPLATES[0].rules
  );

  const [selection, setSelection] = useState<WorkflowNodeSelection>({ kind: "source" });
  const [draggingBlock, setDraggingBlock] = useState<PaletteBlock | null>(null);
  const [hoverStage, setHoverStage] = useState<string | null>(null);
  const [dragOpIdx, setDragOpIdx] = useState<number | null>(null);
  const [triggerDrawSignal, setTriggerDrawSignal] = useState<{
    mode: "polygon" | "line";
    seq: number;
  } | null>(null);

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
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [ruleEditorOpen, setRuleEditorOpen] = useState(false);
  const [projectRuns, setProjectRuns] = useState<RunRecord[]>([]);
  const [noticeMsg, setNoticeMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const loadLibrary = async () => {
    try {
      const [rRes, mRes, imgRes] = await Promise.all([
        api.listRules(),
        api.getProjectModels(),
        api.getImageModels(),
      ]);
      setRules(rRes.rules);
      setLocalModels(mRes.local_models);
      setPresetModels(mRes.preset_models);
      setOpsCatalog(imgRes.ops_catalog || []);
      if (
        projects.length === 0 &&
        mRes.local_models.length > 0 &&
        form.model_path === "yolo11n.pt"
      ) {
        setForm((prev) => ({ ...prev, model_path: mRes.local_models[0].path }));
      }
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  useEffect(() => {
    loadLibrary();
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
      setPreprocessOps(selectedProject.preprocess_ops || []);
      setRois(selectedProject.rois || []);
      setRuleConfigs(selectedProject.rules || []);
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

  useEffect(() => {
    if (!initialTemplate) return;
    setIsCreating(true);
    setForm((prev) => ({
      ...prev,
      name: initialTemplate.title,
      model_path: localModels[0]?.path || initialTemplate.recommendedModel,
      conf_threshold: initialTemplate.confThreshold,
      tracker: initialTemplate.tracker,
    }));
    setPreprocessOps([]);
    setRois(
      initialTemplate.defaultRois.map((r) => ({
        ...r,
        points: r.points.map((p) => [...p] as [number, number]),
      }))
    );
    setRuleConfigs(
      initialTemplate.rules.map((r) => ({ ...r, params: { ...r.params } }))
    );
    setPreflight(null);
    setNoticeMsg(`已載入「${initialTemplate.title}」範本，請設定影片來源後即可啟動執行！`);
    if (initialTemplate.rules.length > 0) {
      setSelection({ kind: "rule", ruleId: initialTemplate.rules[0].rule_id });
    } else {
      setSelection({ kind: "source" });
    }
    onConsumeInitialTemplate?.();
  }, [initialTemplate]);

  const opsCatalogMap = useMemo(() => {
    const map: Record<string, ImageOpCatalogItem> = {};
    for (const item of opsCatalog) {
      map[item.op] = item;
    }
    return map;
  }, [opsCatalog]);

  const ruleMetaMap = useMemo(() => {
    const map: Record<string, RuleMeta> = {};
    for (const r of rules) {
      map[r.rule_id] = r;
    }
    return map;
  }, [rules]);

  const applyTemplate = (tpl: ProjectTemplate) => {
    setForm((prev) => ({
      ...prev,
      name: isCreating || !selectedProject ? tpl.title : prev.name,
      model_path: localModels[0]?.path || tpl.recommendedModel,
      conf_threshold: tpl.confThreshold,
      tracker: tpl.tracker,
    }));
    setRois(
      tpl.defaultRois.map((r) => ({
        ...r,
        points: r.points.map((p) => [...p] as [number, number]),
      }))
    );
    setRuleConfigs(tpl.rules.map((r) => ({ ...r, params: { ...r.params } })));
    setPreflight(null);
    setNoticeMsg(`已套用「${tpl.title}」流程範本`);
    if (tpl.rules.length > 0) {
      setSelection({ kind: "rule", ruleId: tpl.rules[0].rule_id });
    }
  };

  const handleCreateDemo = async () => {
    setCreatingDemo(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await api.createDemoProject();
      await onRefreshProjects();
      setIsCreating(false);
      onSelectProject(res.project.id);
      setNoticeMsg("已建立「入門範例專案」，點擊右上方「開始執行」或「預檢」即可體驗！");
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingDemo(false);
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
      setNoticeMsg(`已上傳 ${res.file_count} 部影片並串接至輸入來源`);
      setPreflight(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setUploadingSource(false);
    }
  };

  const handleAddBlock = (block: PaletteBlock) => {
    if (block.category === "source") {
      setForm((prev) => ({
        ...prev,
        source_type: block.sourceType,
        source_uri:
          block.sourceType === "webcam" && !prev.source_uri ? "0" : prev.source_uri,
      }));
      setPreflight(null);
      setSelection({ kind: "source" });
      setNoticeMsg(`輸入來源已切換為「${block.label}」`);
      return;
    }

    if (block.category === "preprocess") {
      const meta = opsCatalogMap[block.op];
      const defaults: Record<string, number | boolean> = {};
      if (meta) {
        for (const [k, s] of Object.entries(meta.params)) {
          defaults[k] = s.default;
        }
      }
      const nextOp: ImageOpInstance = {
        uid: `${block.op}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        op: block.op,
        label: block.label,
        enabled: true,
        params: defaults,
      };
      setPreprocessOps((prev) => [...prev, nextOp]);
      setSelection({ kind: "preprocess", uid: nextOp.uid });
      setNoticeMsg(`已串接前處理積木「${block.label}」`);
      return;
    }

    if (block.category === "roi") {
      setSelection({ kind: "roi", drawHint: block.drawMode });
      setTriggerDrawSignal((prev) => ({
        mode: block.drawMode,
        seq: (prev?.seq || 0) + 1,
      }));
      if (!preflight?.source_meta.preview_jpeg_b64 && form.source_uri.trim()) {
        handlePreflight(false);
      }
      setNoticeMsg(`已切換至畫布並啟動「${block.label}」繪製模式`);
      return;
    }

    if (block.category === "rule") {
      const meta = ruleMetaMap[block.ruleId];
      setRuleConfigs((prev) => {
        const exists = prev.find((r) => r.rule_id === block.ruleId);
        if (exists) {
          return prev.map((r) =>
            r.rule_id === block.ruleId ? { ...r, enabled: true } : r
          );
        }
        return [
          ...prev,
          {
            rule_id: block.ruleId,
            enabled: true,
            params: { ...(meta?.params || {}) },
          },
        ];
      });
      setSelection({ kind: "rule", ruleId: block.ruleId });
      setNoticeMsg(`已串接判斷規則「${block.label}」`);
    }
  };

  const handleCanvasDrop = (e: React.DragEvent, targetStage?: string) => {
    e.preventDefault();
    e.stopPropagation();
    setHoverStage(null);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleUploadVideos(e.dataTransfer.files);
      setSelection({ kind: "source" });
      setDraggingBlock(null);
      return;
    }
    let block: PaletteBlock | null = draggingBlock;
    if (!block) {
      try {
        const raw = e.dataTransfer.getData("text/plain");
        if (raw) block = JSON.parse(raw) as PaletteBlock;
      } catch {
        // ignore invalid drag payload
      }
    }
    setDraggingBlock(null);
    if (!block) return;
    if (targetStage && block.category !== targetStage) {
      // Allow smart cross-routing even if user drops slightly above/below target box
      handleAddBlock(block);
      return;
    }
    handleAddBlock(block);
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

  const removeRule = (ruleId: string) => {
    setRuleConfigs((prev) => prev.filter((r) => r.rule_id !== ruleId));
    if (selection.kind === "rule" && selection.ruleId === ruleId) {
      setSelection({ kind: "model" });
    }
  };

  const applyClassToEnabledRule = (clsName: string) => {
    const target =
      (selection.kind === "rule"
        ? ruleConfigs.find((r) => r.rule_id === selection.ruleId)
        : undefined) || ruleConfigs.find((r) => r.enabled);
    if (!target) {
      setNoticeMsg(`模型支援「${clsName}」，請先從左側串接規則後再點擊填入`);
      return;
    }
    const key = ["target_classes", "target_class", "primary_class"].find(
      (k) => k in target.params
    );
    if (!key) {
      setNoticeMsg(`已選類別：${clsName}`);
      return;
    }
    updateRuleParam(target.rule_id, key, clsName);
    setNoticeMsg(`已將「${clsName}」填入規則 ${target.rule_id}`);
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const payload = {
        ...form,
        rois,
        rules: ruleConfigs,
        preprocess_ops: preprocessOps,
      };
      if (isCreating || !selectedProject) {
        const res = await api.createProject(payload);
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(res.project.id);
        setNoticeMsg("已建立並儲存流程專案");
      } else {
        await api.updateProject(selectedProject.id, payload);
        await onRefreshProjects();
        setNoticeMsg("已儲存流程設定");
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
      const payload = {
        ...form,
        rois,
        rules: ruleConfigs,
        preprocess_ops: preprocessOps,
      };
      let pid = selectedProject?.id;
      if (isCreating || !pid) {
        const res = await api.createProject(payload);
        pid = res.project.id;
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(pid);
      } else {
        await api.updateProject(pid, payload);
        await onRefreshProjects();
      }
      await onStartRun(pid);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const enabledRulesCount = ruleConfigs.filter((r) => r.enabled).length;
  const enabledOpsCount = preprocessOps.filter((o) => o.enabled).length;
  const hasSourceReady = Boolean(form.source_uri.trim());
  const roiNamesSet = useMemo(() => new Set(rois.map((r) => r.name)), [rois]);
  const missingRoiRef = useMemo(() => {
    for (const rc of ruleConfigs) {
      if (!rc.enabled) continue;
      for (const k of ["roi_name", "line_name"]) {
        const ref = String(rc.params?.[k] || "").trim();
        if (ref && !roiNamesSet.has(ref)) return ref;
      }
    }
    return null;
  }, [ruleConfigs, roiNamesSet]);

  return (
    <div className="flex h-full flex-col gap-3 p-4" translate="no">
      {/* Compact Studio Project & Action Bar */}
      <div className="studio-panel relative z-20 flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Project Switcher Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setProjectMenuOpen((v) => !v)}
              className="flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 px-3.5 py-1.5 text-xs font-bold text-zinc-900 transition hover:bg-white"
            >
              <FolderKanban className="h-3.5 w-3.5 text-indigo-600" />
              <span className="max-w-[180px] truncate">
                {isCreating || !selectedProject ? "＋ 新建流程專案" : selectedProject.name}
              </span>
              <span className="rounded-full bg-zinc-200/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600">
                {projects.length}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
            </button>

            {projectMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setProjectMenuOpen(false)}
                />
                <div className="absolute left-0 top-full z-40 mt-1.5 w-80 rounded-2xl border border-zinc-200 bg-white p-2 shadow-xl">
                <div className="mb-1.5 flex items-center justify-between px-2 py-1 text-[11px] font-bold text-zinc-500">
                  <span>切換現有專案</span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCreating(true);
                      setForm({
                        ...DEFAULT_FORM,
                        model_path: localModels[0]?.path || "yolo11n.pt",
                      });
                      setPreprocessOps([]);
                      setRois([]);
                      setRuleConfigs([]);
                      setPreflight(null);
                      setModelInfo(null);
                      setSelection({ kind: "source" });
                      setProjectMenuOpen(false);
                    }}
                    className="flex items-center gap-1 rounded-full bg-zinc-900 px-2.5 py-0.5 text-[10px] font-semibold text-white hover:bg-zinc-800"
                  >
                    <Plus className="h-3 w-3" />
                    <span>新建空白流程</span>
                  </button>
                </div>
                <div className="max-h-64 space-y-1 overflow-y-auto">
                  {projects.map((p) => {
                    const active = !isCreating && p.id === selectedProjectId;
                    return (
                      <div
                        key={p.id}
                        onClick={() => {
                          setIsCreating(false);
                          onSelectProject(p.id);
                          setProjectMenuOpen(false);
                        }}
                        className={`flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-xs transition ${
                          active ? "bg-indigo-50 text-indigo-900" : "hover:bg-zinc-50"
                        }`}
                      >
                        <div className="min-w-0 flex-1 pr-2">
                          <div className="truncate font-semibold">{p.name}</div>
                          <div className="truncate font-mono text-[10px] text-zinc-400">
                            {(p.rules || []).filter((r) => r.enabled).length} 規則 ·{" "}
                            {(p.rois || []).length} ROI ·{" "}
                            {(p.preprocess_ops || []).filter((o) => o.enabled).length} 前處理
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              const res = await api.duplicateProject(p.id);
                              await onRefreshProjects();
                              setIsCreating(false);
                              onSelectProject(res.project.id);
                              setProjectMenuOpen(false);
                            }}
                            className="rounded p-1 text-zinc-400 hover:bg-white hover:text-indigo-600"
                            title="複製專案"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              await api.deleteProject(p.id);
                              await onRefreshProjects();
                            }}
                            className="rounded p-1 text-zinc-400 hover:bg-white hover:text-rose-600"
                            title="刪除專案"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {projects.length === 0 && (
                    <p className="py-4 text-center text-[11px] text-zinc-400">尚無專案</p>
                  )}
                </div>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTemplateModalOpen(true)}
            className="flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50/80 px-3.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100/80"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>行業範本庫</span>
          </button>

          <button
            type="button"
            onClick={handleCreateDemo}
            disabled={creatingDemo}
            className="flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/15 disabled:opacity-50"
          >
            <Rocket className="h-3.5 w-3.5" />
            <span>{creatingDemo ? "建立中..." : "一鍵範例"}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {noticeMsg && (
            <span className="hidden rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-medium text-emerald-700 xl:inline">
              ✓ {noticeMsg}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setSelection({ kind: "preflight" });
              handlePreflight(true);
            }}
            disabled={runningPreflight}
            className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
            <span>{runningPreflight ? "預檢中..." : "預檢"}</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="flex items-center gap-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "儲存..." : "儲存流程"}</span>
          </button>
          <button
            type="button"
            onClick={handleStart}
            disabled={starting}
            className="flex items-center gap-1.5 rounded-full bg-indigo-600 px-4 py-1.5 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{starting ? "啟動中..." : "開始執行"}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Main 3-Pane Workflow Studio */}
      <div className="grid flex-1 grid-cols-12 gap-3.5 overflow-hidden">
        {/* Left: Feature Blocks Palette */}
        <WorkflowPalette
          opsCatalog={opsCatalog}
          rules={rules}
          activeRuleConfigs={ruleConfigs}
          onAddBlock={handleAddBlock}
          onDragStartBlock={setDraggingBlock}
          onOpenRuleEditor={() => setRuleEditorOpen(true)}
          onReloadRules={async () => {
            await loadLibrary();
            setNoticeMsg("已重新載入規則庫");
          }}
        />

        {/* Center: Optical Spine Connected Workflow Canvas */}
        <main
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => handleCanvasDrop(e)}
          className="studio-panel col-span-5 flex flex-col overflow-y-auto p-4"
          style={{
            backgroundImage: "radial-gradient(rgba(148,163,184,0.28) 1px, transparent 1px)",
            backgroundSize: "18px 18px",
          }}
        >
          <div className="mb-3.5 flex items-center justify-between">
            <div>
              <h2 className="text-xs font-extrabold tracking-tight text-slate-900">
                OPTICAL WORKFLOW PIPELINE
              </h2>
              <p className="text-[10px] text-slate-400">
                點選任一步驟節點在右側微調參數，或由左側拖入模組積木串接
              </p>
            </div>
            <span className="rounded-full border border-slate-200/80 bg-white px-2.5 py-0.5 font-mono text-[10px] font-semibold text-slate-600 shadow-sm">
              {enabledOpsCount} 前處理 · {rois.length} ROI · {enabledRulesCount} 規則
            </span>
          </div>

          <div className="relative mx-auto w-full max-w-xl space-y-3 pb-4 pl-8">
            {/* Continuous Optical Spine Vertical Track */}
            <div className="pointer-events-none absolute bottom-8 left-[13px] top-5 w-0.5 rounded-full bg-gradient-to-b from-sky-400 via-blue-500 to-emerald-400 opacity-50" />

            {/* Step 1: Source */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "source"
                    ? "border-blue-600 bg-slate-900 text-blue-300 ring-4 ring-blue-500/15"
                    : hasSourceReady
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                01
              </span>
              <div
                onClick={() => setSelection({ kind: "source" })}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("source");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={(e) => handleCanvasDrop(e, "source")}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  selection.kind === "source"
                    ? "border-blue-500 ring-2 ring-blue-500/20"
                    : hoverStage === "source" || draggingBlock?.category === "source"
                    ? "border-sky-400 bg-sky-50/40 ring-2 ring-sky-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                    <Video className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                      <span>1. 影像輸入來源</span>
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                        {form.source_type === "folder"
                          ? "資料夾批次"
                          : form.source_type === "video"
                          ? "單一影片"
                          : form.source_type === "webcam"
                          ? "攝影機"
                          : "RTSP 串流"}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          hasSourceReady
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {hasSourceReady ? "✓ 已就緒" : "待設定"}
                      </span>
                    </div>
                    <p className="mt-0.5 max-w-[300px] truncate font-mono text-[11px] text-zinc-500">
                      {form.source_uri || "尚未設定來源路徑（點此選擇或拖曳影片檔）"}
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-medium text-blue-600">設定 →</span>
              </div>
            </div>
            </div>

            {/* Step 2: Preprocess Pipeline */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "preprocess"
                    ? "border-indigo-600 bg-slate-900 text-indigo-300 ring-4 ring-indigo-500/15"
                    : enabledOpsCount > 0
                    ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                02
              </span>
              <div
                onClick={() => setSelection({ kind: "preprocess" })}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("preprocess");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={(e) => handleCanvasDrop(e, "preprocess")}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  selection.kind === "preprocess"
                    ? "border-indigo-500 ring-2 ring-indigo-500/20"
                    : hoverStage === "preprocess" || draggingBlock?.category === "preprocess"
                    ? "border-indigo-400 bg-indigo-50/40 ring-2 ring-indigo-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                    <SlidersHorizontal className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-zinc-900">
                      2. 影像前處理管線（可拖拉排序）
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {enabledOpsCount > 0
                        ? `將依序套用 ${enabledOpsCount} 項處理後才進行 AI 推論`
                        : "選填步驟 · 預設直接送入原始影像"}
                    </div>
                  </div>
                </div>
              </div>

              {preprocessOps.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  {preprocessOps.map((op, idx) => (
                    <div
                      key={op.uid}
                      draggable
                      onDragStart={(e) => {
                        e.stopPropagation();
                        setDragOpIdx(idx);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={(e) => {
                        e.stopPropagation();
                        if (dragOpIdx !== null && dragOpIdx !== idx) {
                          const next = [...preprocessOps];
                          const [moved] = next.splice(dragOpIdx, 1);
                          next.splice(idx, 0, moved);
                          setPreprocessOps(next);
                        }
                        setDragOpIdx(null);
                      }}
                      onDragEnd={() => setDragOpIdx(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelection({ kind: "preprocess", uid: op.uid });
                      }}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        op.enabled
                          ? "border-indigo-200 bg-indigo-50/80 text-indigo-800"
                          : "border-zinc-200 bg-zinc-50 text-zinc-400 line-through"
                      }`}
                      title="可左右拖拉調整前處理順序"
                    >
                      <GripHorizontal className="h-3 w-3 cursor-grab text-indigo-400" />
                      <span className="font-mono text-[10px]">#{idx + 1}</span>
                      <span>{op.label || opsCatalogMap[op.op]?.label || op.op}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreprocessOps((prev) => prev.filter((o) => o.uid !== op.uid));
                        }}
                        className="ml-0.5 rounded-full p-0.5 text-zinc-400 hover:bg-white hover:text-rose-600"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2 text-center text-[11px] text-slate-400">
                  從左側拖入「CLAHE 提亮 / 高斯模糊 / 銳化」至此串接
                </div>
              )}
            </div>
            </div>

            {/* Step 3: YOLO Detection & Tracking */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "model"
                    ? "border-blue-600 bg-slate-900 text-blue-300 ring-4 ring-blue-500/15"
                    : "border-slate-200 bg-white text-slate-600"
                }`}
              >
                03
              </span>
              <div
                onClick={() => setSelection({ kind: "model" })}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  selection.kind === "model"
                    ? "border-blue-500 ring-2 ring-blue-500/20"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-zinc-900 text-white">
                    <Cpu className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                      <span>3. YOLO AI 偵測與追蹤</span>
                      <span className="rounded-full bg-zinc-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-700">
                        {form.model_path.split(/[\\/]/).pop()}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-500">
                      conf {form.conf_threshold} ·{" "}
                      {form.tracker === "none" ? "無追蹤" : form.tracker.replace(".yaml", "")} ·{" "}
                      {form.imgsz}px · {form.frame_stride}x 跳幀
                    </p>
                  </div>
                </div>
                <span className="text-[10px] font-medium text-blue-600">微調 →</span>
              </div>
            </div>
            </div>

            {/* Step 4: ROI & Virtual Line */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "roi"
                    ? "border-violet-600 bg-slate-900 text-violet-300 ring-4 ring-violet-500/15"
                    : rois.length > 0
                    ? "border-violet-300 bg-violet-50 text-violet-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                04
              </span>
              <div
                onClick={() => setSelection({ kind: "roi" })}
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("roi");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={(e) => handleCanvasDrop(e, "roi")}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  selection.kind === "roi"
                    ? "border-violet-500 ring-2 ring-violet-500/20"
                    : hoverStage === "roi" || draggingBlock?.category === "roi"
                    ? "border-violet-400 bg-violet-50/40 ring-2 ring-violet-200"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
                    <Pentagon className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                      <span>4. 空間警戒區 (ROI) 與越線 (Line)</span>
                      {missingRoiRef ? (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          ⚠ 缺「{missingRoiRef}」
                        </span>
                      ) : rois.length > 0 ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          ✓ {rois.length} 個區域
                        </span>
                      ) : (
                        <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-500">
                          選填
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      {rois.length > 0
                        ? `已定義 ${rois.length} 個區域／線段，點擊在右側畫布編輯`
                        : "從左側拖入「ROI 多邊形」或「虛擬越線」立刻框選"}
                    </div>
                  </div>
                </div>
                <span className="text-[10px] font-medium text-indigo-600">畫布 →</span>
              </div>

              {rois.length > 0 ? (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {rois.map((r) => (
                    <span
                      key={r.id}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        r.type === "line"
                          ? "border-amber-200 bg-amber-50 text-amber-800"
                          : "border-violet-200 bg-violet-50 text-violet-800"
                      }`}
                    >
                      <span>{r.type === "line" ? "線" : "區"}</span>
                      <span className="font-mono">{r.name}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRois((prev) => prev.filter((item) => item.id !== r.id));
                        }}
                        className="rounded-full p-0.5 opacity-60 hover:bg-white hover:opacity-100"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="mt-2.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-2 text-center text-[11px] text-slate-400">
                  免畫區域也可略過；拖入左側 ROI／越線可開啟畫布標記
                </div>
              )}
            </div>
            </div>

            {/* Step 5: Connected Rules */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "rule"
                    ? "border-rose-600 bg-slate-900 text-rose-300 ring-4 ring-rose-500/15"
                    : enabledRulesCount > 0
                    ? "border-rose-300 bg-rose-50 text-rose-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                05
              </span>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setHoverStage("rule");
                }}
                onDragLeave={() => setHoverStage(null)}
                onDrop={(e) => handleCanvasDrop(e, "rule")}
                className={`rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  hoverStage === "rule" || draggingBlock?.category === "rule"
                    ? "border-rose-400 bg-rose-50/35 ring-2 ring-rose-200"
                    : "border-slate-200/90"
                }`}
              >
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                    <ShieldAlert className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-zinc-900">
                      5. 規則邏輯判斷（可多條並行）
                    </div>
                    <div className="text-[10px] text-zinc-400">
                      點擊任一條規則卡片於右側微調門檻與綁定區域
                    </div>
                  </div>
                </div>
              </div>

              {ruleConfigs.length > 0 ? (
                <div className="space-y-2">
                  {ruleConfigs.map((cfg) => {
                    const meta = ruleMetaMap[cfg.rule_id];
                    const isSelected =
                      selection.kind === "rule" && selection.ruleId === cfg.rule_id;
                    return (
                      <div
                        key={cfg.rule_id}
                        onClick={() => setSelection({ kind: "rule", ruleId: cfg.rule_id })}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                          isSelected
                            ? "border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/20"
                            : cfg.enabled
                            ? "border-zinc-200 bg-zinc-50/70 hover:border-indigo-300"
                            : "border-zinc-200 bg-zinc-50/40 opacity-55"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={cfg.enabled}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => meta && toggleRule(meta)}
                              className="h-3.5 w-3.5 accent-indigo-600"
                            />
                            <span className="truncate font-bold text-zinc-800">
                              {meta?.name || cfg.rule_id}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate pl-5 font-mono text-[10px] text-zinc-500">
                            {summarizeRuleParams(cfg.params || {})}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeRule(cfg.rule_id);
                          }}
                          className="rounded-full p-1 text-zinc-400 hover:bg-white hover:text-rose-600"
                          title="從流程移除此規則"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 py-3 text-center text-[11px] text-slate-400">
                  將左側「ROI 停留 / 越線計數 / 自訂 .py 規則」拖入此區（不串接規則＝純偵測框模式）
                </div>
              )}
            </div>
            </div>

            {/* Step 6: Preflight & Execution History */}
            <div className="relative">
              <span
                className={`absolute -left-8 top-4 flex h-7 w-7 items-center justify-center rounded-xl border font-mono text-[10px] font-extrabold shadow-sm transition ${
                  selection.kind === "preflight"
                    ? "border-emerald-600 bg-slate-900 text-emerald-300 ring-4 ring-emerald-500/15"
                    : preflight?.ready
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-white text-slate-500"
                }`}
              >
                06
              </span>
              <div
                onClick={() => setSelection({ kind: "preflight" })}
                className={`cursor-pointer rounded-2xl border bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(15,23,42,0.04)] transition ${
                  selection.kind === "preflight"
                    ? "border-emerald-500 ring-2 ring-emerald-500/20"
                    : "border-slate-200/90 hover:border-slate-300"
                }`}
              >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`flex h-7 w-7 items-center justify-center rounded-xl ${
                      preflight?.ready
                        ? "bg-emerald-50 text-emerald-600"
                        : "bg-zinc-100 text-zinc-600"
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-zinc-900">6. 預檢健檢與輸出執行</div>
                    <div className="text-[10px] text-zinc-500">
                      {preflight
                        ? preflight.ready
                          ? `✓ 預檢通過 (${preflight.source_meta.video_count} 部影片)`
                          : "預檢發現異常，點此查看詳情"
                        : `點擊右上「預檢」或查看近期 ${projectRuns.length} 筆結果`}
                    </div>
                  </div>
                </div>
                <span className="text-[10px] font-medium text-blue-600">紀錄 →</span>
              </div>
            </div>
            </div>
          </div>
        </main>

        {/* Right: Focused Node Parameter Inspector & Canvas */}
        <WorkflowInspector
          selection={selection}
          form={form}
          onChangeForm={(patch) => {
            setForm((prev) => ({ ...prev, ...patch }));
            if ("model_path" in patch) setModelInfo(null);
            if ("source_uri" in patch || "source_type" in patch) setPreflight(null);
          }}
          preprocessOps={preprocessOps}
          onChangePreprocessOps={setPreprocessOps}
          rois={rois}
          onChangeRois={setRois}
          rules={rules}
          ruleConfigs={ruleConfigs}
          onUpdateRuleParam={updateRuleParam}
          onToggleRule={toggleRule}
          onRemoveRule={removeRule}
          localModels={localModels}
          presetModels={presetModels}
          modelInfo={modelInfo}
          inspectingModel={inspectingModel}
          onInspectModel={handleInspectModel}
          onApplyClassToRule={applyClassToEnabledRule}
          preflight={preflight}
          runningPreflight={runningPreflight}
          onRunPreflight={handlePreflight}
          uploadingSource={uploadingSource}
          onUploadVideos={handleUploadVideos}
          onOpenPicker={(mode, target) =>
            setPickerState({
              open: true,
              mode,
              title:
                target === "model"
                  ? "瀏覽並選擇本機 YOLO 模型 (.pt)"
                  : mode === "dir"
                  ? "瀏覽並選擇影片資料夾"
                  : "瀏覽並選擇單一影片檔案",
              initialPath: target === "model" ? form.model_path : form.source_uri,
              target,
            })
          }
          projectRuns={projectRuns}
          onOpenBatchRun={onOpenBatchRun}
          onSelectRoiNode={() => setSelection({ kind: "roi" })}
          deviceInfo={deviceInfo}
          triggerDrawSignal={triggerDrawSignal}
        />
      </div>

      {/* Visual Industry Template Gallery Modal */}
      {templateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs">
          <div className="studio-panel flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-600" />
                <div>
                  <h2 className="text-sm font-bold text-zinc-900">跨行業 AI 場景範本庫</h2>
                  <p className="text-[11px] text-zinc-400">
                    選擇貼近您場域的範本一鍵套用模型、ROI 幾何與警報規則，之後可隨時於右側微調
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setTemplateModalOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid flex-1 grid-cols-1 gap-3 overflow-y-auto p-5 md:grid-cols-2">
              {PROJECT_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.id}
                  onClick={() => {
                    applyTemplate(tpl);
                    setTemplateModalOpen(false);
                  }}
                  className="group cursor-pointer rounded-2xl border border-zinc-200/90 bg-white p-4 transition hover:-translate-y-0.5 hover:border-indigo-400 hover:shadow-studio-hover"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700">
                      {tpl.industry}
                    </span>
                    <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600">
                      {tpl.badge}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-zinc-900 group-hover:text-indigo-700">
                    {tpl.title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-500">{tpl.subtitle}</p>
                  <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-2.5 text-[11px]">
                    <span className="font-mono text-zinc-400">
                      {tpl.rules.length > 0
                        ? `${tpl.rules.length} 條規則 · ${tpl.defaultRois.length} 個區域`
                        : "純偵測無規則"}
                    </span>
                    <span className="font-semibold text-indigo-600 group-hover:translate-x-0.5 transition">
                      套用此場景 →
                    </span>
                  </div>
                </div>
              ))}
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
        onSaved={loadLibrary}
      />
    </div>
  );
};
