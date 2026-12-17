import {
  BrowseResponse,
  CompareRunsResult,
  DatasetBox,
  DatasetItemRecord,
  DatasetRecord,
  DeviceInfo,
  GroundTruthEvent,
  ImageModelsResponse,
  ImagePredictResponse,
  ModelInspectInfo,
  MultiRuleSweepResult,
  PreflightResponse,
  Project,
  QuickVideoSummary,
  RuleMeta,
  RunEvaluationResult,
  RunRecord,
  StrideBenchmarkResult,
  SweepResult,
  VideoEvent,
  VideoPlaybackData,
  VideoRecord,
} from "../types";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body.detail) detail = body.detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new Error("請求逾時，請檢查後端狀態")), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

export const api = {
  health: () =>
    apiFetch<{ name: string; version: string; status: string; device_info?: DeviceInfo }>("/api/health"),

  listProjects: () => apiFetch<{ projects: Project[] }>("/api/projects"),
  createProject: (data: Omit<Project, "id" | "created_at">) =>
    apiFetch<{ project: Project }>("/api/projects", { method: "POST", body: JSON.stringify(data) }),
  updateProject: (id: string, patch: Partial<Project>) =>
    apiFetch<{ project: Project }>(`/api/projects/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteProject: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/projects/${id}`, { method: "DELETE" }),
  duplicateProject: (id: string) =>
    apiFetch<{ project: Project }>(`/api/projects/${id}/duplicate`, { method: "POST" }),
  inspectPath: (path: string) =>
    apiFetch<{ exists: boolean; is_file: boolean; is_dir: boolean; video_count: number; sample_files?: string[] }>(
      `/api/projects/utils/inspect-path?path=${encodeURIComponent(path)}`
    ),
  browsePath: (path = "", mode: "all" | "dir" | "video" | "model" = "all") =>
    apiFetch<BrowseResponse>(
      `/api/projects/utils/browse?path=${encodeURIComponent(path)}&mode=${mode}`
    ),
  getProjectModels: () =>
    apiFetch<{
      local_models: { name: string; path: string }[];
      preset_models: { name: string; label: string; task: string }[];
    }>("/api/projects/utils/models"),
  inspectModel: (model_path: string, load_if_missing = false) =>
    apiFetch<ModelInspectInfo>("/api/projects/utils/inspect-model", {
      method: "POST",
      body: JSON.stringify({ model_path, load_if_missing }),
    }),
  uploadProjectSource: async (files: FileList | File[]) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    const res = await fetch("/api/projects/utils/upload-source", { method: "POST", body: fd });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || res.statusText);
    }
    return res.json() as Promise<{
      source_type: "folder" | "video";
      source_uri: string;
      file_count: number;
      files: string[];
    }>;
  },
  preflightProject: (payload: {
    model_path: string;
    source_type: string;
    source_uri: string;
    rois: unknown[];
    rules: unknown[];
    preprocess_ops?: unknown[];
    load_model?: boolean;
  }) =>
    apiFetch<PreflightResponse>("/api/projects/utils/preflight", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createDemoProject: () =>
    apiFetch<{ project: Project }>("/api/projects/utils/create-demo", { method: "POST" }),

  listRules: () =>
    apiFetch<{ rules: RuleMeta[]; errors: { file: string; error: string }[]; rules_dir: string }>(
      "/api/rules"
    ),
  reloadRules: () =>
    apiFetch<{ reloaded: boolean; count: number; errors: { file: string; error: string }[]; rules: RuleMeta[] }>(
      "/api/rules/reload",
      { method: "POST" }
    ),
  listRuleFiles: () =>
    apiFetch<{ files: { name: string; size_bytes: number }[]; rules_dir: string }>("/api/rules/files"),
  readRuleFile: (name: string) =>
    apiFetch<{ filename: string; exists: boolean; content: string }>(
      `/api/rules/file?name=${encodeURIComponent(name)}`
    ),
  saveRuleFile: (filename: string, content: string) =>
    apiFetch<{
      saved: boolean;
      filename: string;
      count: number;
      errors: { file: string; error: string }[];
      rules: RuleMeta[];
    }>("/api/rules/file", {
      method: "PUT",
      body: JSON.stringify({ filename, content }),
    }),

  listRuns: (projectId?: string) =>
    apiFetch<{ runs: RunRecord[] }>(
      projectId ? `/api/runs?project_id=${encodeURIComponent(projectId)}` : "/api/runs"
    ),
  startRun: (project_id: string) =>
    apiFetch<{ run: RunRecord }>("/api/runs/start", {
      method: "POST",
      body: JSON.stringify({ project_id }),
    }),
  controlRun: (
    runId: string,
    payload: {
      action: string;
      delta?: number;
      rate?: number;
      rule_id?: string;
      params?: Record<string, unknown>;
    }
  ) =>
    apiFetch<{ ok: boolean }>(`/api/runs/${runId}/control`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  recomputeRun: (
    runId: string,
    payload?: {
      rule_id?: string;
      params?: Record<string, unknown>;
      overrides?: { rule_id: string; params: Record<string, unknown> }[];
      sync_project?: boolean;
    }
  ) =>
    apiFetch<{ run: RunRecord; parent_run_id?: string; total_alerts: number }>(`/api/runs/${runId}/recompute`, {
      method: "POST",
      body: payload ? JSON.stringify(payload) : undefined,
    }),

  listGroundTruth: (videoId: string) =>
    apiFetch<{ ground_truth: GroundTruthEvent[] }>(`/api/videos/${videoId}/ground-truth`),
  addGroundTruth: (
    videoId: string,
    payload: {
      label?: string;
      start_sec: number;
      end_sec: number;
      start_frame?: number;
      end_frame?: number;
      note?: string;
    }
  ) =>
    apiFetch<{ ground_truth: GroundTruthEvent }>(`/api/videos/${videoId}/ground-truth`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateGroundTruth: (gtId: string, payload: { label?: string; note?: string }) =>
    apiFetch<{ ground_truth: GroundTruthEvent }>(`/api/ground-truth/${gtId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteGroundTruth: (gtId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/ground-truth/${gtId}`, { method: "DELETE" }),

  evaluateRun: (
    runId: string,
    opts?: { ruleId?: string; iouThreshold?: number; toleranceSec?: number }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.ruleId) qs.set("rule_id", opts.ruleId);
    if (opts?.iouThreshold !== undefined) qs.set("iou_threshold", String(opts.iouThreshold));
    if (opts?.toleranceSec !== undefined) qs.set("tolerance_sec", String(opts.toleranceSec));
    const q = qs.toString();
    return apiFetch<RunEvaluationResult>(`/api/runs/${runId}/evaluate${q ? `?${q}` : ""}`, {
      method: "POST",
    });
  },
  sweepRun: (
    runId: string,
    payload?: {
      rule_id?: string;
      param_grid?: Record<string, unknown[]>;
      iou_threshold?: number;
      tolerance_sec?: number;
    }
  ) =>
    apiFetch<SweepResult>(`/api/runs/${runId}/sweep`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  sweepAllRules: (
    runId: string,
    payload?: { iou_threshold?: number; tolerance_sec?: number }
  ) =>
    apiFetch<MultiRuleSweepResult>(`/api/runs/${runId}/sweep-all`, {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }),
  compareRuns: (run_id_a: string, run_id_b: string) =>
    apiFetch<CompareRunsResult>("/api/runs/compare", {
      method: "POST",
      body: JSON.stringify({ run_id_a, run_id_b }),
    }),
  benchmarkRun: (runId: string) =>
    apiFetch<StrideBenchmarkResult>(`/api/runs/${runId}/benchmark`),
  exportRunGt: (runId: string) =>
    apiFetch<{ run_id: string; project_id: string; count: number; items: unknown[] }>(
      `/api/runs/${runId}/export-gt`
    ),
  importRunGt: (
    runId: string,
    payload: {
      items: {
        filename: string;
        label?: string;
        start_sec: number;
        end_sec: number;
        start_frame?: number;
        end_frame?: number;
        note?: string;
      }[];
      replace_existing?: boolean;
    }
  ) =>
    apiFetch<{ run_id: string; imported: number; skipped: number }>(
      `/api/runs/${runId}/import-gt`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  listRunVideos: (runId: string, onlyAlerts = false) =>
    apiFetch<{ videos: VideoRecord[] }>(
      `/api/runs/${runId}/videos?only_alerts=${onlyAlerts ? "true" : "false"}`
    ),
  getVideoEvents: (videoId: string) =>
    apiFetch<{ events: VideoEvent[] }>(`/api/videos/${videoId}/events`),
  getVideoPlayback: (videoId: string) =>
    apiFetch<VideoPlaybackData>(`/api/videos/${videoId}/playback`),
  videoStreamUrl: (videoId: string) => `/api/videos/${videoId}/stream`,
  videoFrameUrl: (videoId: string, frameIdx: number) =>
    `/api/videos/${videoId}/frame/${Math.max(0, Math.floor(frameIdx))}`,
  videoThumbnailUrl: (videoId: string) => `/api/videos/${videoId}/thumbnail`,
  exportAnnotatedVideoUrl: (videoId: string) => `/api/videos/${videoId}/export-annotated`,
  exportRunCsvUrl: (runId: string) => `/api/runs/${runId}/export-csv`,

  getImageModels: () => apiFetch<ImageModelsResponse>("/api/image/models"),
  previewImageOps: async (file: File, ops: unknown[], signal?: AbortSignal) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("ops_json", JSON.stringify(ops));
    const res = await fetchWithTimeout(
      "/api/image/preview-ops",
      { method: "POST", body: fd },
      30000,
      signal
    );
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || res.statusText);
    }
    return res.json() as Promise<{ width: number; height: number; preprocessed_jpeg_b64: string }>;
  },
  predictImage: async (
    file: File,
    options: {
      modelName: string;
      conf: number;
      iou: number;
      imgsz: number;
      ops: unknown[];
      signal?: AbortSignal;
    }
  ) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("model_name", options.modelName);
    fd.append("conf", String(options.conf));
    fd.append("iou", String(options.iou));
    fd.append("imgsz", String(options.imgsz));
    fd.append("ops_json", JSON.stringify(options.ops));
    const res = await fetchWithTimeout(
      "/api/image/predict",
      { method: "POST", body: fd },
      120000,
      options.signal
    );
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || res.statusText);
    }
    return res.json() as Promise<ImagePredictResponse>;
  },
  startQuickVideo: async (options: {
    file?: File | null;
    sourceUri?: string;
    modelName: string;
    conf: number;
    iou: number;
    imgsz: number;
    ops: unknown[];
    signal?: AbortSignal;
  }) => {
    const fd = new FormData();
    if (options.file) fd.append("file", options.file);
    if (options.sourceUri) fd.append("source_uri", options.sourceUri);
    fd.append("model_name", options.modelName);
    fd.append("conf", String(options.conf));
    fd.append("iou", String(options.iou));
    fd.append("imgsz", String(options.imgsz));
    fd.append("ops_json", JSON.stringify(options.ops));
    const res = await fetch("/api/image/video/start", {
      method: "POST",
      body: fd,
      signal: options.signal,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || res.statusText);
    }
    return res.json() as Promise<{ session_id: string; filename: string }>;
  },
  controlQuickVideo: (sessionId: string, payload: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>(`/api/image/video/${sessionId}/control`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getQuickVideoSummary: (sessionId: string) =>
    apiFetch<QuickVideoSummary>(`/api/image/video/${sessionId}/summary`),
  quickVideoFrameUrl: (
    sessionId: string,
    frameIdx: number,
    kind: "annotated" | "preprocessed" | "original" = "annotated"
  ) => `/api/image/video/${sessionId}/frame/${frameIdx}?kind=${kind}`,
  quickVideoDownloadUrl: (sessionId: string) => `/api/image/video/${sessionId}/download`,

  listDatasets: () => apiFetch<{ datasets: DatasetRecord[] }>("/api/datasets"),
  createDataset: (payload: { name: string; description?: string; classes: string[] }) =>
    apiFetch<{ dataset: DatasetRecord }>("/api/datasets", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateDataset: (
    datasetId: string,
    payload: {
      name?: string;
      description?: string;
      classes?: string[];
      class_remap?: Record<string, number>;
    }
  ) =>
    apiFetch<{ dataset: DatasetRecord }>(`/api/datasets/${datasetId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteDataset: (datasetId: string) =>
    apiFetch<{ deleted: boolean }>(`/api/datasets/${datasetId}`, { method: "DELETE" }),
  listDatasetItems: (datasetId: string) =>
    apiFetch<{ dataset: DatasetRecord; items: DatasetItemRecord[] }>(
      `/api/datasets/${datasetId}/items`
    ),
  uploadDatasetImages: async (
    datasetId: string,
    files: FileList | File[],
    split: "auto" | "train" | "val" = "auto"
  ) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    fd.append("split", split);
    const res = await fetch(`/api/datasets/${datasetId}/upload-images`, {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.detail || res.statusText);
    }
    return res.json() as Promise<{
      dataset: DatasetRecord;
      items: DatasetItemRecord[];
      added: number;
    }>;
  },
  importVideoFramesToDataset: (
    datasetId: string,
    payload: {
      video_id: string;
      interval_sec?: number;
      max_frames?: number;
      only_alerts?: boolean;
      prelabel?: boolean;
      model_name?: string;
      conf?: number;
      split?: "auto" | "train" | "val";
    }
  ) =>
    apiFetch<{ dataset: DatasetRecord; items: DatasetItemRecord[]; added: number }>(
      `/api/datasets/${datasetId}/import-video-frames`,
      { method: "POST", body: JSON.stringify(payload) }
    ),
  datasetItemImageUrl: (itemId: string) => `/api/dataset-items/${itemId}/image`,
  updateDatasetItemAnnotations: (
    itemId: string,
    payload: { annotations?: DatasetBox[]; split?: "train" | "val" }
  ) =>
    apiFetch<{ item: DatasetItemRecord; dataset: DatasetRecord }>(
      `/api/dataset-items/${itemId}/annotations`,
      { method: "PUT", body: JSON.stringify(payload) }
    ),
  deleteDatasetItem: (itemId: string) =>
    apiFetch<{ deleted: boolean; dataset: DatasetRecord }>(`/api/dataset-items/${itemId}`, {
      method: "DELETE",
    }),
  autoSplitDataset: (datasetId: string, val_ratio = 0.2) =>
    apiFetch<{ dataset: DatasetRecord; train_count: number; val_count: number }>(
      `/api/datasets/${datasetId}/auto-split`,
      { method: "POST", body: JSON.stringify({ val_ratio }) }
    ),
  prelabelDataset: (
    datasetId: string,
    payload: {
      item_ids?: string[];
      model_name: string;
      conf: number;
      imgsz?: number;
      overwrite?: boolean;
      add_missing_classes?: boolean;
    }
  ) =>
    apiFetch<{
      dataset: DatasetRecord;
      processed: number;
      boxes_added: number;
      items: DatasetItemRecord[];
    }>(`/api/datasets/${datasetId}/prelabel`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  exportDatasetYoloUrl: (datasetId: string) => `/api/datasets/${datasetId}/export-yolo`,
};

export function createQuickVideoSocket(sessionId: string): WebSocket {
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return new WebSocket(`${proto}://${window.location.host}/ws/quick-video/${sessionId}`);
}

export function createLiveSocket(runId: string): WebSocket {
  const proto = window.location.protocol === "https:" ? "wss" : "ws";
  return new WebSocket(`${proto}://${window.location.host}/ws/live/${runId}`);
}
