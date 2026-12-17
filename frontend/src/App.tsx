import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Cpu,
  Database,
  Film,
  FolderKanban,
  HelpCircle,
  Image as ImageIcon,
  LayoutGrid,
  Rocket,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ProjectTemplate } from "./data/projectTemplates";
import { BatchReviewCenter } from "./pages/BatchReviewCenter";
import { DatasetStudio } from "./pages/DatasetStudio";
import { ImageStudio } from "./pages/ImageStudio";
import { LiveStudio } from "./pages/LiveStudio";
import { ProjectsPage } from "./pages/ProjectsPage";
import { StudioHomePage, StudioTabId } from "./pages/StudioHomePage";
import { DeviceInfo, Project } from "./types";

type TabId = StudioTabId;

const VALID_TABS: TabId[] = ["home", "image", "projects", "live", "results", "dataset"];

export default function App() {
  const initialSearch = new URLSearchParams(window.location.search);
  const initTabRaw = (initialSearch.get("tab") as TabId) || "home";
  const initRun = initialSearch.get("run");
  const initVideo = initialSearch.get("video");
  const initTimeRaw = initialSearch.get("t");
  const initTimeSec = initTimeRaw ? Number(initTimeRaw) : null;

  const [tab, setTab] = useState<TabId>(VALID_TABS.includes(initTabRaw) ? initTabRaw : "home");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<ProjectTemplate | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(initRun);
  const [selectedBatchRunId, setSelectedBatchRunId] = useState<string | null>(initRun);
  const [reviewVideoId, setReviewVideoId] = useState<string | null>(initVideo);
  const [appVersion, setAppVersion] = useState("0.11.2");
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const refreshProjects = useCallback(async () => {
    const res = await api.listProjects();
    setProjects(res.projects);
    if (!selectedProjectId && res.projects.length > 0) {
      setSelectedProjectId(res.projects[0].id);
    }
  }, [selectedProjectId]);

  useEffect(() => {
    api
      .health()
      .then((h) => {
        setAppVersion(h.version);
        if (h.device_info) setDeviceInfo(h.device_info);
      })
      .catch(() => {});
    refreshProjects().catch(() => {});
  }, []);

  const handleStartRun = async (projectId: string) => {
    const res = await api.startRun(projectId);
    setActiveRunId(res.run.id);
    setSelectedBatchRunId(res.run.id);
    setTab("live");
  };

  const handleCreateDemoAndOpen = async () => {
    const res = await api.createDemoProject();
    await refreshProjects();
    setSelectedProjectId(res.project.id);
    setTab("projects");
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set("tab", tab);
    if (tab === "live" && activeRunId) {
      params.set("run", activeRunId);
      params.delete("video");
      params.delete("t");
    } else if (tab === "results" && selectedBatchRunId) {
      params.set("run", selectedBatchRunId);
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ""}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [tab, activeRunId, selectedBatchRunId]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const navItems: {
    id: TabId;
    code: string;
    label: string;
    hint: string;
    icon: React.ReactNode;
    badge?: string | number;
  }[] = [
    {
      id: "home",
      code: "00",
      label: "Studio 總覽",
      hint: "視覺平台工作中心",
      icon: <LayoutGrid className="h-4 w-4" />,
    },
    {
      id: "image",
      code: "01",
      label: "影像工作台",
      hint: "圖片／影片前處理快測",
      icon: <ImageIcon className="h-4 w-4" />,
    },
    {
      id: "projects",
      code: "02",
      label: "場景與規則",
      hint: "流程編排・ROI／範本",
      icon: <FolderKanban className="h-4 w-4" />,
      badge: projects.length > 0 ? projects.length : undefined,
    },
    {
      id: "live",
      code: "03",
      label: "即時監控室",
      hint: "HUD 觀看與暫停微調",
      icon: <Activity className="h-4 w-4" />,
    },
    {
      id: "results",
      code: "04",
      label: "結果檢閱台",
      hint: "精華・GT・PR・比較匯出",
      icon: <Film className="h-4 w-4" />,
    },
    {
      id: "dataset",
      code: "05",
      label: "資料集標註",
      hint: "畫框縮放・切分比例・匯出",
      icon: <Database className="h-4 w-4" />,
    },
  ];

  return (
    <div
      className="flex h-screen flex-col overflow-hidden bg-transparent text-slate-900 lg:flex-row"
      translate="no"
    >
      {/* Floating Optical Command Rail (Desktop) */}
      <aside className="hidden w-[240px] shrink-0 flex-col p-3 pr-0 lg:flex">
        <div className="flex h-full flex-col justify-between rounded-[22px] border border-slate-200/80 bg-white/90 p-3.5 shadow-[0_14px_38px_rgba(15,23,42,0.06)] backdrop-blur-xl">
          <div>
            {/* Brand Identity */}
            <button
              type="button"
              onClick={() => setTab("home")}
              className="group flex w-full items-center gap-3 rounded-2xl border border-slate-200/70 bg-gradient-to-br from-slate-50 to-white px-3 py-2.5 text-left transition hover:border-blue-200 hover:shadow-sm"
            >
              <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-slate-900 via-slate-800 to-blue-950 text-white shadow-sm ring-1 ring-blue-500/30">
                <svg
                  viewBox="0 0 24 24"
                  className="h-[18px] w-[18px] text-blue-400 transition-transform duration-300 group-hover:scale-105"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                >
                  <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
                  <circle cx="12" cy="12" r="3" fill="currentColor" />
                </svg>
                <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-400 ring-2 ring-white" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] font-black tracking-tight text-slate-900">
                    VisionFlow
                  </span>
                  <span className="rounded-md bg-blue-50 px-1.5 py-0.5 font-mono text-[9.5px] font-bold text-blue-700 ring-1 ring-blue-200/70">
                    v{appVersion}
                  </span>
                </div>
                <p className="truncate text-[10px] font-medium text-slate-400">
                  YoloDashboard Studio
                </p>
              </div>
            </button>

            {/* Section Label */}
            <div className="mt-5 mb-2 flex items-center justify-between px-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                Workspaces
              </span>
              <span className="h-px flex-1 bg-slate-200/75 ml-2.5" />
            </div>

            {/* Numbered Optical Rail Nav */}
            <nav className="space-y-1.5">
              {navItems.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`group relative flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2.5 text-left transition-all ${
                      active
                        ? "bg-gradient-to-r from-slate-900 via-slate-900 to-blue-950 text-white shadow-[0_10px_22px_rgba(30,64,175,0.22)]"
                        : "text-slate-600 hover:bg-slate-100/85 hover:text-slate-900"
                    }`}
                  >
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl transition ${
                        active
                          ? "bg-white/15 text-blue-300 ring-1 ring-white/15"
                          : "bg-slate-100 text-slate-500 group-hover:bg-white group-hover:text-blue-600 group-hover:shadow-sm"
                      }`}
                    >
                      {item.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`font-mono text-[9.5px] font-bold ${
                            active ? "text-blue-300" : "text-slate-400"
                          }`}
                        >
                          {item.code}
                        </span>
                        <span className="truncate text-[12.5px] font-bold tracking-tight">
                          {item.label}
                        </span>
                      </div>
                      <p
                        className={`truncate text-[10px] ${
                          active ? "text-slate-300" : "text-slate-400"
                        }`}
                      >
                        {item.hint}
                      </p>
                    </div>
                    {item.id === "live" && activeRunId && (
                      <span
                        className="relative flex h-2 w-2 shrink-0"
                        title="目前有監控任務"
                      >
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                      </span>
                    )}
                    {item.badge !== undefined && !(item.id === "live" && activeRunId) && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          active
                            ? "bg-white/15 text-blue-200"
                            : "bg-slate-200/75 text-slate-600"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Bottom Telemetry & Quickstart Dock */}
          <div className="space-y-2 border-t border-slate-200/70 pt-3">
            {deviceInfo && (
              <div
                title={
                  deviceInfo.warning ||
                  `PyTorch ${deviceInfo.torch_version} · ${deviceInfo.device_name}`
                }
                className="rounded-2xl border border-slate-200/80 bg-slate-50/85 px-3 py-2"
              >
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-slate-700">
                    <Cpu className="h-3.5 w-3.5 text-slate-500" />
                    推論運算資源
                  </span>
                  <span
                    className={`flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                      deviceInfo.cuda_available
                        ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                        : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        deviceInfo.cuda_available ? "bg-emerald-500" : "bg-amber-500"
                      }`}
                    />
                    {deviceInfo.cuda_available ? "CUDA" : "CPU"}
                  </span>
                </div>
                <p className="mt-1 truncate font-mono text-[10px] text-slate-500">
                  {deviceInfo.cuda_available ? deviceInfo.device_name : `CPU 模式 · Torch ${deviceInfo.torch_version}`}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="flex w-full items-center justify-between rounded-2xl border border-blue-200/80 bg-gradient-to-r from-blue-50/90 to-indigo-50/70 px-3 py-2 text-[11.5px] font-bold text-blue-800 transition hover:border-blue-300 hover:shadow-sm"
            >
              <span className="flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-blue-600" />
                互動上手指南
              </span>
              <span className="rounded-full bg-white/90 px-1.5 py-0.5 font-mono text-[9.5px] text-blue-600 shadow-sm">
                5 Steps
              </span>
            </button>
          </div>
        </div>
      </aside>

      {/* Compact Responsive Top Bar (< 1024px) */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-slate-200/80 bg-white/90 px-3 backdrop-blur-md lg:hidden">
        <button
          type="button"
          onClick={() => setTab("home")}
          className="flex items-center gap-2"
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-blue-400">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="text-left">
            <div className="text-xs font-black text-slate-900">VisionFlow</div>
            <div className="font-mono text-[10px] text-slate-400">v{appVersion}</div>
          </div>
        </button>

        <nav className="flex items-center gap-1 overflow-x-auto rounded-full border border-slate-200/80 bg-slate-100/85 p-1">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                  active
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {item.icon}
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          className="rounded-full border border-slate-200 bg-white p-1.5 text-blue-600"
          title="使用指南"
        >
          <HelpCircle className="h-4 w-4" />
        </button>
      </header>

      {/* Main Optical Viewport */}
      <main className="flex-1 overflow-hidden p-2 lg:p-3">
        <div className="h-full w-full overflow-hidden rounded-[22px] border border-slate-200/75 bg-white/45 shadow-[0_10px_32px_rgba(15,23,42,0.04)]">
          <ErrorBoundary>
            {tab === "home" && (
              <StudioHomePage
                key="home"
                projects={projects}
                deviceInfo={deviceInfo}
                onNavigateTab={setTab}
                onSelectProjectAndEdit={(pid) => {
                  setSelectedProjectId(pid);
                  setTab("projects");
                }}
                onApplyTemplateAndOpen={(tpl) => {
                  setPendingTemplate(tpl);
                  setTab("projects");
                }}
                onStartProjectRun={handleStartRun}
                onCreateDemoAndOpen={handleCreateDemoAndOpen}
                onOpenBatchRun={(rid) => {
                  setSelectedBatchRunId(rid);
                  setTab("results");
                }}
              />
            )}
            {tab === "image" && <ImageStudio key="image" />}
            {tab === "projects" && (
              <ProjectsPage
                key="projects"
                projects={projects}
                selectedProjectId={selectedProjectId}
                onSelectProject={setSelectedProjectId}
                onRefreshProjects={refreshProjects}
                onStartRun={handleStartRun}
                deviceInfo={deviceInfo}
                initialTemplate={pendingTemplate}
                onConsumeInitialTemplate={() => setPendingTemplate(null)}
                onOpenBatchRun={(rid) => {
                  setSelectedBatchRunId(rid);
                  setTab("results");
                }}
              />
            )}
            {tab === "live" && (
              <LiveStudio
                key="live"
                runId={activeRunId}
                project={selectedProject}
                projects={projects}
                onRefreshProjects={refreshProjects}
                onStartProject={handleStartRun}
                onGoProjects={() => setTab("projects")}
                onGoBatchWall={(rid) => {
                  setSelectedBatchRunId(rid);
                  setTab("results");
                }}
                onOpenReview={(rid, vid) => {
                  setSelectedBatchRunId(rid);
                  if (vid) setReviewVideoId(vid);
                  setTab("results");
                }}
              />
            )}
            {tab === "results" && (
              <BatchReviewCenter
                key="results"
                selectedRunId={selectedBatchRunId}
                onSelectRunId={setSelectedBatchRunId}
                initialVideoId={reviewVideoId}
                initialTimeSec={Number.isFinite(initTimeSec) ? initTimeSec : null}
              />
            )}
            {tab === "dataset" && <DatasetStudio key="dataset" />}
          </ErrorBoundary>
        </div>
      </main>

      {/* Interactive 4-Step Studio Quickstart Guide Modal */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
          <div className="studio-panel w-full max-w-3xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-50 text-blue-600 ring-1 ring-blue-200/80">
                  <Rocket className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    VisionFlow · YoloDashboard 跨行業視覺 AI 快速上手指南
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    只需「YOLO 推論一次 + 快取重複調參」，適用工安、零售人流、交通、倉儲安防與環境監測
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 p-5 text-xs md:grid-cols-2">
              {[
                {
                  step: "01",
                  tabId: "image" as TabId,
                  title: "影像工作台 · 快速試模型與前處理",
                  desc: "拖入多張圖片或影片測試預設／本地 .pt 模型（det/seg），搭配高斯模糊、銳化、CLAHE 提亮檢視效果。",
                  action: "前往影像工作台",
                },
                {
                  step: "02",
                  tabId: "projects" as TabId,
                  title: "場景與規則 · 行業範本與 ROI 編排",
                  desc: "從「行業範本庫」一鍵套用倉儲禁區、門市越線人流、工地安全帽或違停偵測流程，直接畫區並串接多條規則。",
                  action: "前往場景與規則",
                },
                {
                  step: "03",
                  tabId: "live" as TabId,
                  title: "即時監控室 · 暫停即時微調門檻",
                  desc: "即時觀察偵測框與規則狀態；可隨時按「暫停」修改停留秒數、越線方向或信心門檻並逐幀回退檢查。",
                  action: "前往即時監控室",
                },
                {
                  step: "04",
                  tabId: "results" as TabId,
                  title: "結果檢閱台 · 精華過濾與 PR 優化",
                  desc: "只看異常影片與觸發精華、2×2/3×3 同步檢閱、動態多軌時間軸與 PR 曲線掃描，產生新版 Run 對比並匯出 H.264 MP4／CSV。",
                  action: "前往結果檢閱台",
                },
                {
                  step: "05",
                  tabId: "dataset" as TabId,
                  title: "資料集標註 · 放大畫框與 YOLO 匯出",
                  desc: "上傳圖片或從執行影片擷取影格，支援放大標記區與四角/四邊微調框線、自訂 Train/Val/Test 比例，並匯出 data.yaml 訓練包。",
                  action: "前往資料集標註",
                },
              ].map((card) => (
                <div
                  key={card.step}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-slate-50/75 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-900 font-mono text-[10px] font-bold text-blue-300">
                        {card.step}
                      </span>
                      <h3 className="font-bold text-slate-900">{card.title}</h3>
                    </div>
                    <p className="mt-2 leading-relaxed text-slate-500">{card.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTab(card.tabId);
                      setGuideOpen(false);
                    }}
                    className="mt-3 self-start rounded-full border border-blue-200 bg-white px-3 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
                  >
                    {card.action} →
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
