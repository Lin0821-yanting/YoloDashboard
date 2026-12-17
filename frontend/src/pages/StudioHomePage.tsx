import React, { useEffect, useState } from "react";
import {
  Activity,
  ArrowRight,
  Cpu,
  Database,
  Film,
  FolderKanban,
  Image as ImageIcon,
  Layers,
  Play,
  Rocket,
  ShieldCheck,
  Sparkles,
  Workflow,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { PROJECT_TEMPLATES, ProjectTemplate } from "../data/projectTemplates";
import { DeviceInfo, Project, RunRecord } from "../types";

export type StudioTabId = "home" | "image" | "projects" | "live" | "results" | "dataset";

interface StudioHomePageProps {
  projects: Project[];
  deviceInfo: DeviceInfo | null;
  onNavigateTab: (tab: StudioTabId) => void;
  onSelectProjectAndEdit: (projectId: string) => void;
  onApplyTemplateAndOpen: (tpl: ProjectTemplate) => void;
  onStartProjectRun: (projectId: string) => Promise<void>;
  onCreateDemoAndOpen: () => Promise<void>;
  onOpenBatchRun: (runId: string) => void;
}

export const StudioHomePage: React.FC<StudioHomePageProps> = ({
  projects,
  deviceInfo,
  onNavigateTab,
  onSelectProjectAndEdit,
  onApplyTemplateAndOpen,
  onStartProjectRun,
  onCreateDemoAndOpen,
  onOpenBatchRun,
}) => {
  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [ruleCount, setRuleCount] = useState<number>(5);
  const [busyDemo, setBusyDemo] = useState(false);
  const [busyRunId, setBusyRunId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api
      .listRuns()
      .then((r) => setRuns(r.runs || []))
      .catch(() => {});
    api
      .listRules()
      .then((r) => setRuleCount((r.rules || []).length))
      .catch(() => {});
  }, []);

  const totalAlerts = runs.reduce(
    (sum, r) => sum + Number((r.summary?.total_alerts as number | undefined) || 0),
    0
  );

  const workspaces: {
    id: StudioTabId;
    num: string;
    title: string;
    desc: string;
    cta: string;
    accent: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: "image",
      num: "01",
      title: "快速影像與前處理工作台",
      desc: "直接拖入多張照片或影片，搭配 11 項 OpenCV 濾鏡實測 YOLO 偵測／分割表現與單物件放大定位。",
      cta: "開啟影像工作台",
      accent: "from-sky-500 to-blue-600",
      icon: <ImageIcon className="h-5 w-5" />,
    },
    {
      id: "projects",
      num: "02",
      title: "場景流程編排與 ROI 畫布",
      desc: "視覺化串接「輸入 → 前處理 → YOLO → 區域/越線 → 規則」，內建 7 大跨行業範本與 Python 熱重載。",
      cta: "編排 AI 流程",
      accent: "from-blue-600 to-indigo-600",
      icon: <Workflow className="h-5 w-5" />,
    },
    {
      id: "live",
      num: "03",
      title: "即時串流與暫停調參除錯室",
      desc: "即看即時框線與觸發事件，隨時暫停、上一幀回退、現場更改停留秒數與門檻，保留狀態驗證效果。",
      cta: "進入監控室",
      accent: "from-emerald-500 to-teal-600",
      icon: <Activity className="h-5 w-5" />,
    },
    {
      id: "results",
      num: "04",
      title: "結果檢閱台與 PR 量化評估",
      desc: "只看異常精華、Hover Scrub 多宮格、GT 時間軸標註與 PR 曲線掃描，一鍵產出新版 Run 對比並匯出 H.264 MP4。",
      cta: "檢閱與量化",
      accent: "from-violet-600 to-fuchsia-600",
      icon: <Film className="h-5 w-5" />,
    },
    {
      id: "dataset",
      num: "05",
      title: "YOLO 資料集標註工作台",
      desc: "上傳圖片或從影片擷取影格，支援放大標記畫布與 BBox 縮放微調、自訂 Train/Val/Test 切分與匯出 data.yaml 訓練包。",
      cta: "標註資料集",
      accent: "from-amber-500 to-orange-600",
      icon: <Database className="h-5 w-5" />,
    },
  ];

  return (
    <div className="h-full overflow-y-auto px-5 py-5 lg:px-7" translate="no">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Hero Banner Card */}
        <section className="studio-panel relative overflow-hidden p-6 lg:p-7">
          <div className="pointer-events-none absolute -right-12 -top-16 h-64 w-64 rounded-full bg-gradient-to-br from-blue-500/15 via-indigo-500/10 to-emerald-400/15 blur-2xl" />
          <div className="relative flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-200/80 bg-blue-50/90 px-3 py-1 text-[11px] font-bold text-blue-700">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Cache-First Vision Studio · 推論快取與跨行業規則調校平台</span>
              </div>
              <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-slate-900 lg:text-[28px]">
                模型只跑一次，判斷規則隨心驗證與量化
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-slate-500 lg:text-sm">
                專為工廠職安、零售人流、交通違停、倉儲禁區與研發驗證打造的視覺化 AI 工作區。支援多倍率跳幀、暫停即時改參、版本化快取重算與標準 H.264 報告匯出。
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={busyDemo}
                  onClick={async () => {
                    setBusyDemo(true);
                    setNotice("");
                    try {
                      await onCreateDemoAndOpen();
                    } catch (e) {
                      setNotice(e instanceof Error ? e.message : String(e));
                    } finally {
                      setBusyDemo(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
                >
                  <Rocket className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{busyDemo ? "建立範例專案中..." : "一鍵建立入門範例體驗"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab("projects")}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 transition hover:border-blue-300 hover:bg-blue-50/40"
                >
                  <Layers className="h-3.5 w-3.5 text-blue-600" />
                  <span>瀏覽 7 大行業場景範本</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab("image")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700 transition hover:bg-white"
                >
                  <Zap className="h-3.5 w-3.5 text-amber-500" />
                  <span>先快速測試單圖／影片</span>
                </button>
              </div>
              {notice && <p className="mt-2 text-xs text-rose-600">{notice}</p>}
            </div>

            {/* Live Studio Telemetry Bento 2x2 */}
            <div className="grid grid-cols-2 gap-2.5 lg:w-80">
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  <FolderKanban className="h-3 w-3 text-blue-600" /> 已建場景
                </div>
                <div className="mt-1 font-mono text-xl font-extrabold text-slate-900">{projects.length}</div>
                <div className="text-[10px] text-slate-500">獨立流程配置</div>
              </div>
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  <Film className="h-3 w-3 text-indigo-600" /> 執行批次
                </div>
                <div className="mt-1 font-mono text-xl font-extrabold text-slate-900">{runs.length}</div>
                <div className="text-[10px] text-slate-500">累計 {totalAlerts} 筆異常事件</div>
              </div>
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  <ShieldCheck className="h-3 w-3 text-emerald-600" /> 規則引擎
                </div>
                <div className="mt-1 font-mono text-xl font-extrabold text-slate-900">{ruleCount}</div>
                <div className="text-[10px] text-slate-500">內建 + 自訂 .py</div>
              </div>
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                  <Cpu className="h-3 w-3 text-amber-500" /> 運算節點
                </div>
                <div className="mt-1 truncate font-mono text-sm font-extrabold text-slate-900">
                  {deviceInfo?.cuda_available ? "GPU CUDA" : "本機 CPU"}
                </div>
                <div className="truncate text-[10px] text-slate-500">
                  PyTorch {deviceInfo?.torch_version || "-"}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 5 Workspace Entry Bento Cards */}
        <section>
          <div className="mb-2.5 flex items-center justify-between px-1">
            <h2 className="text-xs font-bold tracking-wider text-slate-500 uppercase">
              五大工作流模組入口
            </h2>
            <span className="text-[11px] text-slate-400">依序或自由切換任一模組</span>
          </div>
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                onClick={() => onNavigateTab(ws.id)}
                className="studio-bento group flex cursor-pointer flex-col justify-between p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <div
                      className={`flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br ${ws.accent} text-white shadow-sm`}
                    >
                      {ws.icon}
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-300 group-hover:text-blue-500">
                      {ws.num}
                    </span>
                  </div>
                  <h3 className="mt-3 text-sm font-bold text-slate-900 group-hover:text-blue-700">
                    {ws.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500">{ws.desc}</p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] font-semibold text-blue-600">
                  <span>{ws.cta}</span>
                  <ArrowRight className="h-3.5 w-3.5 transition group-hover:translate-x-1" />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Bottom 2-Column Bento: Industry Quickstarts + Recent Projects / Runs */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left 7 cols: Cross-Industry Scenarios */}
          <section className="studio-panel col-span-1 p-5 lg:col-span-7">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-900">跨行業即戰場景範本</h2>
                <p className="text-[11px] text-slate-400">
                  點選任一行業範本立即自動載入推薦模型、ROI 幾何與邏輯參數
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab("projects")}
                className="text-[11px] font-semibold text-blue-600 hover:underline"
              >
                全部 {PROJECT_TEMPLATES.length} 個範本 →
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {PROJECT_TEMPLATES.slice(0, 6).map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onApplyTemplateAndOpen(tpl)}
                  className="group rounded-2xl border border-slate-200/80 bg-slate-50/60 p-3.5 text-left transition hover:border-blue-400 hover:bg-white hover:shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                      {tpl.industry}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 group-hover:text-blue-600">
                      套用 →
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-bold text-slate-900">{tpl.title}</div>
                  <div className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-500">
                    {tpl.subtitle}
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Right 5 cols: Active Projects & Latest Runs */}
          <section className="studio-panel col-span-1 flex flex-col justify-between p-5 lg:col-span-5">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">快速繼續最近專案與結果</h2>
                  <p className="text-[11px] text-slate-400">一鍵重跑監控或直接檢視歷史量化報表</p>
                </div>
              </div>

              <div className="space-y-2">
                {projects.slice(0, 3).map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-xs"
                  >
                    <div
                      onClick={() => onSelectProjectAndEdit(p.id)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="truncate font-bold text-slate-900 hover:text-blue-700">
                        {p.name}
                      </div>
                      <div className="truncate font-mono text-[10px] text-slate-400">
                        {(p.rules || []).filter((r) => r.enabled).length} 規則 ·{" "}
                        {p.model_path.split(/[\\/]/).pop()}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectProjectAndEdit(p.id)}
                        className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        編輯
                      </button>
                      <button
                        type="button"
                        disabled={busyRunId === p.id}
                        onClick={async () => {
                          setBusyRunId(p.id);
                          try {
                            await onStartProjectRun(p.id);
                          } catch (e) {
                            setNotice(e instanceof Error ? e.message : String(e));
                          } finally {
                            setBusyRunId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <Play className="h-2.5 w-2.5" />
                        <span>執行</span>
                      </button>
                    </div>
                  </div>
                ))}
                {projects.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-400">
                    尚未建立任何場景，點擊上方「一鍵建立入門範例體驗」立即試用
                  </div>
                )}
              </div>
            </div>

            {runs.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-3">
                <div className="mb-2 flex items-center justify-between text-[11px] font-bold text-slate-500">
                  <span>最近執行批次</span>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("results")}
                    className="font-semibold text-blue-600 hover:underline"
                  >
                    檢閱全部 →
                  </button>
                </div>
                <div className="space-y-1.5">
                  {runs.slice(0, 3).map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => onOpenBatchRun(r.id)}
                      className="flex w-full items-center justify-between rounded-xl border border-slate-200/70 bg-white px-3 py-1.5 text-left text-[11px] transition hover:border-blue-300 hover:bg-blue-50/30"
                    >
                      <span className="font-mono text-slate-700">
                        #{r.id.slice(0, 6)} · {r.started_at.slice(0, 16).replace("T", " ")} · {r.mode}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                          Number((r.summary?.total_alerts as number | undefined) || 0) > 0
                            ? "bg-rose-50 text-rose-700"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {(r.summary?.total_alerts as number | undefined) ?? 0} 事件 →
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
