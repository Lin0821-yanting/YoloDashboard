import React, { useEffect, useState } from "react";
import {
  FolderOpen,
  Play,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Video,
  Camera,
  CheckCircle2,
  AlertTriangle,
} from "lucide-react";
import { api } from "../api/client";
import { Project, ProjectRuleConfig, RoiItem, RuleMeta } from "../types";

interface ProjectsPageProps {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  onRefreshProjects: () => Promise<void>;
  onStartRun: (projectId: string) => Promise<void>;
}

const DEFAULT_FORM = {
  name: "未命名 YOLO 專案",
  model_path: "C:\\Users\\a0905\\yolo11m.pt",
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

  const [isCreating, setIsCreating] = useState(false);
  const [form, setForm] = useState(DEFAULT_FORM);
  const [ruleConfigs, setRuleConfigs] = useState<ProjectRuleConfig[]>([]);
  const [rois, setRois] = useState<RoiItem[]>([]);
  const [pathInfo, setPathInfo] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const loadRules = async () => {
    try {
      const res = await api.listRules();
      setRules(res.rules);
      setRuleErrors(res.errors);
      setRulesDir(res.rules_dir);
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  useEffect(() => {
    loadRules();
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
      setPathInfo("");
      setErrorMsg("");
    }
  }, [selectedProject, isCreating]);

  const handleInspectPath = async () => {
    if (!form.source_uri.trim()) return;
    try {
      const res = await api.inspectPath(form.source_uri);
      if (!res.exists) {
        setPathInfo("找不到指定路徑");
      } else if (res.is_dir) {
        setPathInfo(`資料夾有效，共偵測到 ${res.video_count} 部影片`);
      } else {
        setPathInfo(res.video_count > 0 ? "單一影片檔有效" : "檔案存在，但副檔名非支援影片格式");
      }
    } catch (e) {
      setPathInfo(String(e));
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
    try {
      if (isCreating || !selectedProject) {
        const res = await api.createProject({
          ...form,
          rois,
          rules: ruleConfigs,
        });
        setIsCreating(false);
        await onRefreshProjects();
        onSelectProject(res.project.id);
      } else {
        await api.updateProject(selectedProject.id, {
          ...form,
          rois,
          rules: ruleConfigs,
        });
        await onRefreshProjects();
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
    } catch (e) {
      setErrorMsg(String(e));
    }
  };

  return (
    <div className="grid h-full grid-cols-12 gap-4 bg-slate-50 p-4">
      {/* Left: Project list */}
      <div className="col-span-3 flex flex-col rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-800">專案清單</h2>
          <button
            onClick={() => {
              setIsCreating(true);
              setForm(DEFAULT_FORM);
              setRuleConfigs([]);
              setRois([]);
            }}
            className="flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> 新增專案
          </button>
        </div>
        <div className="flex-1 space-y-2 overflow-y-auto">
          {projects.map((p) => {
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
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">{p.name}</span>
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
                <div className="mt-1 truncate text-xs text-slate-500">
                  {p.source_type}: {p.source_uri || "(未設定)"}
                </div>
                <div className="mt-1 text-[11px] font-medium text-blue-600">
                  啟用規則: {(p.rules || []).filter((r) => r.enabled).length} 條
                </div>
              </div>
            );
          })}
          {projects.length === 0 && (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
              尚未建立專案，請點擊右上角「新增專案」或於右側直接填寫並啟動。
            </div>
          )}
        </div>
      </div>

      {/* Middle: Project config */}
      <div className="col-span-5 flex flex-col gap-4 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-slate-900">
            {isCreating || !selectedProject ? "建立新專案" : `編輯專案：${selectedProject.name}`}
          </h2>
          <div className="flex gap-2">
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" /> {saving ? "儲存中..." : "儲存設定"}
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

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700">
            {errorMsg}
          </div>
        )}

        <div className="space-y-3.5 text-sm">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">專案名稱</label>
            <input
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Ultralytics YOLO 模型路徑 (.pt)
            </label>
            <input
              value={form.model_path}
              onChange={(e) => setForm({ ...form, model_path: e.target.value })}
              placeholder="例如 C:\Users\a0905\yolo11m.pt"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">輸入來源類型</label>
              <select
                value={form.source_type}
                onChange={(e) =>
                  setForm({ ...form, source_type: e.target.value as Project["source_type"] })
                }
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                <option value="folder">批次影片資料夾</option>
                <option value="video">單一影片檔案</option>
                <option value="webcam">本機 Webcam</option>
                <option value="rtsp">RTSP 攝影機串流</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">偵測信心門檻</label>
              <input
                type="number"
                step="0.05"
                min="0.05"
                max="0.95"
                value={form.conf_threshold}
                onChange={(e) =>
                  setForm({ ...form, conf_threshold: parseFloat(e.target.value) || 0.25 })
                }
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">追蹤器 (Tracker)</label>
              <select
                value={form.tracker}
                onChange={(e) => setForm({ ...form, tracker: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              >
                <option value="bytetrack.yaml">ByteTrack</option>
                <option value="botsort.yaml">BoT-SORT</option>
                <option value="none">不追蹤 (僅偵測)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              {form.source_type === "folder"
                ? "影片資料夾路徑"
                : form.source_type === "video"
                ? "影片檔案路徑"
                : form.source_type === "webcam"
                ? "攝影機索引 (例如 0)"
                : "RTSP 串流 URL"}
            </label>
            <div className="flex gap-2">
              <input
                value={form.source_uri}
                onChange={(e) => setForm({ ...form, source_uri: e.target.value })}
                placeholder={
                  form.source_type === "webcam"
                    ? "0"
                    : form.source_type === "rtsp"
                    ? "rtsp://user:pass@192.168.1.100:554/stream"
                    : "C:\\videos\\test_batch"
                }
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
              {(form.source_type === "folder" || form.source_type === "video") && (
                <button
                  type="button"
                  onClick={handleInspectPath}
                  className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-3 text-xs font-medium text-slate-700 hover:bg-slate-200"
                >
                  {form.source_type === "folder" ? (
                    <FolderOpen className="h-3.5 w-3.5" />
                  ) : (
                    <Video className="h-3.5 w-3.5" />
                  )}
                  檢查路徑
                </button>
              )}
              {form.source_type === "webcam" && (
                <span className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
                  <Camera className="h-3.5 w-3.5" /> 即時
                </span>
              )}
            </div>
            {pathInfo && <p className="mt-1 text-xs font-medium text-blue-600">{pathInfo}</p>}
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                已定義 ROI / 越線區域 ({rois.length})
              </span>
              <span className="text-[11px] text-slate-500">可在「即時辨識除錯室」畫布上直接滑鼠繪製</span>
            </div>
            {rois.length === 0 ? (
              <p className="text-xs text-slate-500">
                尚未設定 ROI，進入即時辨識室後可隨時在畫面上拉框或畫線。
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {rois.map((r) => (
                  <span
                    key={r.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
                  >
                    {r.name} ({r.type})
                    <button
                      onClick={() => setRois(rois.filter((x) => x.id !== r.id))}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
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
    </div>
  );
};
