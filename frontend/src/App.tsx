import React, { useCallback, useEffect, useState } from "react";
import { Activity, Film, FolderKanban, HelpCircle, Image as ImageIcon, Rocket, X } from "lucide-react";
import { api } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BatchReviewCenter } from "./pages/BatchReviewCenter";
import { ImageStudio } from "./pages/ImageStudio";
import { LiveStudio } from "./pages/LiveStudio";
import { ProjectsPage } from "./pages/ProjectsPage";
import { DeviceInfo, Project } from "./types";

type TabId = "image" | "projects" | "live" | "results";

export default function App() {
  const initialSearch = new URLSearchParams(window.location.search);
  const initTab = (initialSearch.get("tab") as TabId) || "image";
  const initRun = initialSearch.get("run");
  const initVideo = initialSearch.get("video");
  const initTimeRaw = initialSearch.get("t");
  const initTimeSec = initTimeRaw ? Number(initTimeRaw) : null;

  const [tab, setTab] = useState<TabId>(
    ["image", "projects", "live", "results"].includes(initTab) ? initTab : "image"
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(initRun);
  const [selectedBatchRunId, setSelectedBatchRunId] = useState<string | null>(initRun);
  const [reviewVideoId, setReviewVideoId] = useState<string | null>(initVideo);
  const [appVersion, setAppVersion] = useState("0.9.0");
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

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "image", label: "影像工作台", icon: <ImageIcon className="h-3.5 w-3.5" /> },
    { id: "projects", label: "場景與規則", icon: <FolderKanban className="h-3.5 w-3.5" /> },
    { id: "live", label: "即時監控室", icon: <Activity className="h-3.5 w-3.5" /> },
    { id: "results", label: "結果檢閱台", icon: <Film className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="flex h-screen flex-col bg-transparent text-zinc-900" translate="no">
      {/* Studio Glass Top Bar */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-zinc-200/75 bg-white/85 px-6 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm ring-1 ring-indigo-500/30">
            <svg viewBox="0 0 24 24" className="h-4 w-4 text-indigo-400" fill="none" stroke="currentColor" strokeWidth="2.2">
              <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
              <circle cx="12" cy="12" r="3" fill="currentColor" />
            </svg>
          </div>
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-[15px] font-bold tracking-tight text-zinc-900">YoloDashboard</h1>
            <span className="font-mono text-[11px] font-medium text-zinc-400">v{appVersion}</span>
          </div>
        </div>

        {/* Centered Segmented Pill Navigation */}
        <nav className="inline-flex items-center gap-1 rounded-full border border-zinc-200/80 bg-zinc-100/80 p-1">
          {navItems.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all ${
                  active
                    ? "bg-white text-zinc-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                    : "text-zinc-500 hover:text-zinc-900"
                }`}
              >
                <span className={active ? "text-indigo-600" : "text-zinc-400"}>{item.icon}</span>
                <span>{item.label}</span>
                {item.id === "live" && activeRunId && (
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="目前有監控任務" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Quick Guide + Hardware Status Pill */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="flex items-center gap-1 rounded-full border border-zinc-200/80 bg-white px-3 py-1 text-[11px] font-semibold text-zinc-700 shadow-xs transition hover:border-indigo-300 hover:text-indigo-700"
          >
            <HelpCircle className="h-3.5 w-3.5 text-indigo-600" />
            <span className="hidden sm:inline">使用指南</span>
          </button>
          {deviceInfo && (
            <div
              title={deviceInfo.warning || `PyTorch ${deviceInfo.torch_version} · ${deviceInfo.device_name}`}
              className="flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-3 py-1 text-[11px] font-medium text-zinc-600 shadow-xs"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  deviceInfo.cuda_available ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              <span>{deviceInfo.cuda_available ? deviceInfo.device_name : "CPU 模式"}</span>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden">
        <ErrorBoundary>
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
        </ErrorBoundary>
      </main>

      {/* Interactive 4-Step Studio Quickstart Guide Modal */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs">
          <div className="studio-panel w-full max-w-3xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Rocket className="h-4 w-4 text-indigo-600" />
                <div>
                  <h2 className="text-sm font-bold text-zinc-900">YoloDashboard 跨行業視覺 AI 快速上手指南</h2>
                  <p className="text-[11px] text-zinc-400">
                    只需「YOLO 推論一次 + 快取重複調參」，適用工安、零售人流、交通、倉儲安防與環境監測
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 p-5 text-xs md:grid-cols-2">
              {[
                {
                  step: "1",
                  tabId: "image" as TabId,
                  title: "影像工作台 · 快速試模型與前處理",
                  desc: "拖入多張圖片或影片測試預設／本地 .pt 模型（det/seg），搭配高斯模糊、銳化、CLAHE 提亮檢視效果。",
                  action: "前往影像工作台",
                },
                {
                  step: "2",
                  tabId: "projects" as TabId,
                  title: "場景與規則 · 行業範本與 ROI 編排",
                  desc: "從「行業範本庫」一鍵套用倉儲禁區、門市越線人流、工地安全帽或違停偵測流程，直接畫區並串接多條規則。",
                  action: "前往場景與規則",
                },
                {
                  step: "3",
                  tabId: "live" as TabId,
                  title: "即時監控室 · 暫停即時微調門檻",
                  desc: "即時觀察偵測框與規則狀態；可隨時按「暫停」修改停留秒數、越線方向或信心門檻並逐幀回退檢查。",
                  action: "前往即時監控室",
                },
                {
                  step: "4",
                  tabId: "results" as TabId,
                  title: "結果檢閱台 · 精華過濾與 PR 優化",
                  desc: "只看異常影片與觸發精華、2×2/3×3 同步檢閱、標註/匯入 GT、掃描 PR 曲線產生新版 Run 對比並匯出 H.264 MP4／CSV。",
                  action: "前往結果檢閱台",
                },
              ].map((card) => (
                <div
                  key={card.step}
                  className="flex flex-col justify-between rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-zinc-900 font-mono text-[10px] font-bold text-white">
                        {card.step}
                      </span>
                      <h3 className="font-bold text-zinc-900">{card.title}</h3>
                    </div>
                    <p className="mt-2 leading-relaxed text-zinc-500">{card.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTab(card.tabId);
                      setGuideOpen(false);
                    }}
                    className="mt-3 self-start rounded-full border border-indigo-200 bg-white px-3 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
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
