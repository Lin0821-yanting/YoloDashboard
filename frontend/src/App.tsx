import React, { useCallback, useEffect, useState } from "react";
import { Activity, Film, FolderKanban, Image as ImageIcon, LayoutGrid } from "lucide-react";
import { api } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BatchWall } from "./pages/BatchWall";
import { ImageStudio } from "./pages/ImageStudio";
import { LiveStudio } from "./pages/LiveStudio";
import { ProjectsPage } from "./pages/ProjectsPage";
import { ReviewQueue } from "./pages/ReviewQueue";
import { DeviceInfo, Project } from "./types";

type TabId = "image" | "projects" | "live" | "batch" | "review";

export default function App() {
  const [tab, setTab] = useState<TabId>("image");
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [selectedBatchRunId, setSelectedBatchRunId] = useState<string | null>(null);
  const [reviewVideoId, setReviewVideoId] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState("0.4.4");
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

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const navItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: "image", label: "影像辨識 (圖/影)", icon: <ImageIcon className="h-4 w-4" /> },
    { id: "projects", label: "專案與來源", icon: <FolderKanban className="h-4 w-4" /> },
    { id: "live", label: "即時辨識除錯室", icon: <Activity className="h-4 w-4" /> },
    { id: "batch", label: "批次結果牆", icon: <LayoutGrid className="h-4 w-4" /> },
    { id: "review", label: "連續檢閱器", icon: <Film className="h-4 w-4" /> },
  ];

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-2.5 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 font-bold text-white shadow-sm">
            Y
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold tracking-wide text-slate-900">YoloDashboard</h1>
              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-700">
                v{appVersion}
              </span>
              {deviceInfo && (
                <span
                  title={deviceInfo.warning || `PyTorch ${deviceInfo.torch_version} · ${deviceInfo.device_name}`}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    deviceInfo.cuda_available
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  {deviceInfo.cuda_available ? `GPU: ${deviceInfo.device_name}` : "本機 CPU 模式・較慢"}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">YOLO 影像辨識、即時邏輯除錯與批次檢閱平台</p>
          </div>
        </div>

        <nav className="flex items-center gap-1.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === item.id
                  ? "bg-blue-600 text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-hidden">
        <ErrorBoundary>
          {tab === "image" && <ImageStudio />}
          {tab === "projects" && (
            <ProjectsPage
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefreshProjects={refreshProjects}
              onStartRun={handleStartRun}
              deviceInfo={deviceInfo}
              onOpenBatchRun={(rid) => {
                setSelectedBatchRunId(rid);
                setTab("batch");
              }}
            />
          )}
          {tab === "live" && (
            <LiveStudio
              runId={activeRunId}
              project={selectedProject}
              onRefreshProjects={refreshProjects}
              onGoBatchWall={(rid) => {
                setSelectedBatchRunId(rid);
                setTab("batch");
              }}
              onOpenReview={(rid, vid) => {
                setSelectedBatchRunId(rid);
                if (vid) setReviewVideoId(vid);
                setTab("review");
              }}
            />
          )}
          {tab === "batch" && (
            <BatchWall
              selectedRunId={selectedBatchRunId}
              onSelectRunId={setSelectedBatchRunId}
              onOpenReview={(rid, vid) => {
                setSelectedBatchRunId(rid);
                setReviewVideoId(vid);
                setTab("review");
              }}
            />
          )}
          {tab === "review" && (
            <ReviewQueue runId={selectedBatchRunId} initialVideoId={reviewVideoId} />
          )}
        </ErrorBoundary>
      </main>
    </div>
  );
}
