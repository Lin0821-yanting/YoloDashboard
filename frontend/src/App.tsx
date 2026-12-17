import React, { useCallback, useEffect, useState } from "react";
import { Activity, Film, FolderKanban, Image as ImageIcon } from "lucide-react";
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
  const [appVersion, setAppVersion] = useState("0.7.2");
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);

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
              </button>
            );
          })}
        </nav>

        {/* Right: Minimal Hardware Status Pill */}
        <div className="flex items-center gap-2">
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
              onRefreshProjects={refreshProjects}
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
    </div>
  );
}
