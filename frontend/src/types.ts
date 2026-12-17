export interface RoiItem {
  id: string;
  name: string;
  type: "polygon" | "line";
  points: [number, number][]; // Normalized [0..1] coordinates
  color?: string;
}

export interface ProjectRuleConfig {
  rule_id: string;
  enabled: boolean;
  params: Record<string, string | number | boolean>;
}

export interface DeviceInfo {
  device: string;
  device_name: string;
  cuda_available: boolean;
  torch_version: string;
  warning?: string | null;
}

export interface Project {
  id: string;
  name: string;
  model_path: string;
  source_type: "video" | "folder" | "webcam" | "rtsp";
  source_uri: string;
  rois: RoiItem[];
  rules: ProjectRuleConfig[];
  conf_threshold: number;
  tracker: string;
  imgsz?: number;
  frame_stride?: number;
  preprocess_ops?: ImageOpInstance[];
  created_at: string;
}

export interface RuleParamSchema {
  key: string;
  type: "str" | "int" | "float" | "bool";
  default: string | number | boolean;
}

export interface RuleMeta {
  rule_id: string;
  name: string;
  description: string;
  source: "builtin" | "custom";
  file_path?: string | null;
  params: Record<string, string | number | boolean>;
  param_schema: RuleParamSchema[];
}

export interface Detection {
  cls_id: number;
  cls_name: string;
  conf: number;
  bbox: [number, number, number, number];
  track_id: number | null;
}

export type OverlayItem =
  | {
      kind: "box";
      bbox: [number, number, number, number];
      color: string;
      label: string;
      thickness?: number;
    }
  | {
      kind: "line";
      p1: [number, number];
      p2: [number, number];
      color: string;
      label?: string;
      thickness?: number;
    }
  | {
      kind: "text";
      pos: [number, number];
      text: string;
      color: string;
    };

export interface RuleResultItem {
  rule_id: string;
  rule_name: string;
  triggered: boolean;
  level: "ok" | "warn" | "alert";
  message: string;
  metrics: Record<string, string | number | boolean>;
  overlays: OverlayItem[];
}

export interface LiveEventLogItem {
  video_id?: string;
  frame_idx: number;
  t: number;
  rule_name: string;
  level: "ok" | "warn" | "alert";
  message: string;
  filename: string;
}

export interface LiveFramePayload {
  type: "frame" | "run_status" | "error" | "rules_reloaded";
  run_id?: string;
  video_id?: string;
  video_index?: number;
  video_total?: number;
  filename?: string;
  frame_idx?: number;
  total_frames?: number;
  fps?: number;
  actual_fps?: number;
  width?: number;
  height?: number;
  paused?: boolean;
  speed_rate?: number;
  status?: string;
  triggered?: boolean;
  level?: "ok" | "warn" | "alert";
  frame_jpeg_b64?: string;
  detections?: Detection[];
  rois?: RoiItem[];
  rule_results?: RuleResultItem[];
  event_log?: LiveEventLogItem[];
  message?: string;
}

export interface RunRecord {
  id: string;
  project_id: string;
  status: string;
  mode: "batch" | "live";
  started_at: string;
  finished_at?: string | null;
  summary: Record<string, unknown>;
  config_snapshot?: {
    project_id?: string;
    name?: string;
    model_path?: string;
    source_type?: string;
    source_uri?: string;
    rois?: RoiItem[];
    rules?: ProjectRuleConfig[];
    conf_threshold?: number;
    tracker?: string;
    imgsz?: number;
    frame_stride?: number;
    preprocess_ops?: ImageOpInstance[];
  };
}

export interface VideoRecord {
  id: string;
  run_id: string;
  file_path: string;
  filename: string;
  fps: number;
  width: number;
  height: number;
  total_frames: number;
  cache_path?: string | null;
  thumbnail_path?: string | null;
  alert_count: number;
  status: string;
  summary: Record<string, unknown>;
}

export interface VideoEvent {
  id: string;
  video_id: string;
  rule_id?: string;
  rule_name: string;
  level: "ok" | "warn" | "alert";
  start_frame: number;
  end_frame: number;
  start_sec: number;
  end_sec: number;
  message: string;
  metrics: Record<string, unknown>;
}

export interface PlaybackFrame {
  frame_idx: number;
  t: number;
  detections: Detection[];
  overlays: OverlayItem[];
  triggered: boolean;
  level: "ok" | "warn" | "alert";
  rule_results: Omit<RuleResultItem, "overlays">[];
}

export interface VideoPlaybackData {
  video_id: string;
  fps: number;
  width: number;
  height: number;
  total_frames: number;
  rois: RoiItem[];
  frames: PlaybackFrame[];
  events: VideoEvent[];
}

export interface ImageOpParamSchema {
  label: string;
  type: "int" | "float" | "bool";
  default: number | boolean;
  min?: number;
  max?: number;
  step?: number;
}

export interface ImageOpCatalogItem {
  op: string;
  label: string;
  description: string;
  params: Record<string, ImageOpParamSchema>;
}

export interface ImageOpInstance {
  uid: string;
  op: string;
  label: string;
  enabled: boolean;
  params: Record<string, number | boolean>;
}

export interface ImageModelsResponse {
  presets: {
    families: string[];
    tasks: { id: "det" | "seg"; label: string; suffix: string }[];
    sizes: { id: string; label: string }[];
  };
  local_models: { name: string; path: string }[];
  ops_catalog: ImageOpCatalogItem[];
}

export interface ImageDetectionItem {
  index: number;
  cls_id: number;
  cls_name: string;
  conf: number;
  bbox: [number, number, number, number];
  has_mask: boolean;
  mask_area_px: number | null;
  mask_polygon?: [number, number][] | null;
}

export interface ImagePredictResponse {
  model_used: string;
  task: "det" | "seg";
  width: number;
  height: number;
  preprocess_ms: number;
  inference_ms: number;
  detection_count: number;
  class_counts: Record<string, number>;
  detections: ImageDetectionItem[];
  preprocessed_jpeg_b64: string;
  annotated_jpeg_b64: string;
}

export interface QuickVideoFramePayload {
  type: "frame" | "status" | "error";
  session_id?: string;
  filename?: string;
  model_used?: string;
  frame_idx?: number;
  total_frames?: number;
  fps?: number;
  actual_fps?: number;
  elapsed_sec?: number;
  eta_sec?: number | null;
  progress_pct?: number;
  width?: number;
  height?: number;
  paused?: boolean;
  speed_rate?: number;
  task?: "det" | "seg";
  preprocess_ms?: number;
  inference_ms?: number;
  detection_count?: number;
  class_counts?: Record<string, number>;
  detections?: ImageDetectionItem[];
  original_jpeg_b64?: string;
  preprocessed_jpeg_b64?: string;
  annotated_jpeg_b64?: string;
  status?: string;
  message?: string;
  processed_frames?: number;
  total_detections?: number;
  class_totals?: Record<string, number>;
  video_ready?: boolean;
}

export interface QuickVideoFrameRecord {
  frame_idx: number;
  t: number;
  task: "det" | "seg";
  model_used: string;
  width: number;
  height: number;
  preprocess_ms: number;
  inference_ms: number;
  detection_count: number;
  class_counts: Record<string, number>;
  detections: ImageDetectionItem[];
}

export interface QuickVideoSummary {
  session_id: string;
  filename: string;
  model_used: string;
  status: string;
  error_message?: string | null;
  fps: number;
  width: number;
  height: number;
  total_frames: number;
  processed_frames: number;
  total_detections: number;
  class_totals: Record<string, number>;
  video_ready: boolean;
  frames: QuickVideoFrameRecord[];
}

export interface BrowseEntry {
  name: string;
  path: string;
  kind?: "model" | "video";
  size_mb?: number;
}

export interface BrowseResponse {
  current_path: string;
  parent_path: string | null;
  shortcuts: { label: string; path: string }[];
  dirs: BrowseEntry[];
  files: BrowseEntry[];
  video_count_here: number;
}

export interface ModelInspectInfo {
  model_path: string;
  resolved_path: string;
  exists_local: boolean;
  is_preset: boolean;
  size_mb: number | null;
  loaded: boolean;
  task: string;
  class_count: number;
  classes: { id: number; name: string }[];
}

export interface GroundTruthEvent {
  id: string;
  video_id: string;
  label: string;
  start_sec: number;
  end_sec: number;
  start_frame: number;
  end_frame: number;
  note: string;
  created_at: string;
}

export interface MatchDetailItem {
  pred_idx?: number;
  gt_idx?: number;
  pred_id?: string;
  gt_id?: string;
  tiou: number;
  method?: string;
  rule_id?: string;
}

export interface RunEvaluationResult {
  run_id: string;
  rule_id?: string | null;
  video_count: number;
  annotated_video_count: number;
  pred_count: number;
  gt_count: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
  mean_tiou?: number;
  iou_threshold: number;
  tolerance_sec: number;
  tp_pred_ids: string[];
  fp_pred_ids: string[];
  fn_gt_ids: string[];
  match_details?: MatchDetailItem[];
  per_video: {
    video_id: string;
    filename: string;
    pred_count: number;
    gt_count: number;
    tp: number;
    fp: number;
    fn: number;
    precision: number;
    recall: number;
    f1: number;
  }[];
  per_rule?: Record<
    string,
    {
      pred_count: number;
      gt_count: number;
      tp: number;
      fp: number;
      fn: number;
      precision: number;
      recall: number;
      f1: number;
    }
  >;
}

export interface SweepPoint {
  params: Record<string, string | number | boolean>;
  tp: number;
  fp: number;
  fn: number;
  total_alerts: number;
  precision: number;
  recall: number;
  f1: number;
  elapsed_ms: number;
}

export interface SweepResult {
  run_id: string;
  rule_id: string;
  param_keys: string[];
  default_grid?: Record<string, (string | number | boolean)[]>;
  conf_threshold?: number;
  iou_threshold?: number;
  tolerance_sec?: number;
  ap?: number;
  available_rules?: { rule_id: string; params: Record<string, string | number | boolean> }[];
  combo_count: number;
  total_frames: number;
  source_stride?: number;
  gt_count: number;
  total_sweep_ms: number;
  avg_recompute_ms: number;
  estimated_yolo_single_ms: number;
  estimated_yolo_sweep_ms: number;
  yolo_timing_source?: string;
  speedup_vs_yolo: number;
  best: SweepPoint;
  results: SweepPoint[];
}

export interface MultiRuleSweepResult {
  run_id: string;
  conf_threshold: number;
  iou_threshold: number;
  tolerance_sec: number;
  total_frames: number;
  total_sweep_ms: number;
  macro_ap: number;
  macro_f1: number;
  sweeps: SweepResult[];
}

export interface CompareRunsResult {
  run_a: RunRecord;
  run_b: RunRecord;
  eval_a: RunEvaluationResult;
  eval_b: RunEvaluationResult;
  video_diffs: {
    filename: string;
    video_id_a: string | null;
    video_id_b: string | null;
    alerts_a: number;
    alerts_b: number;
    delta: number;
    events_a: VideoEvent[];
    events_b: VideoEvent[];
  }[];
}

export interface StrideBenchmarkResult {
  run_id: string;
  imgsz: number;
  source_stride?: number;
  yolo_timing_source?: string;
  total_frames: number;
  rows: {
    frame_stride: number;
    yolo_calls: number;
    estimated_total_ms: number | null;
    estimated_fps: number | null;
    recompute_ms: number;
    total_alerts: number | null;
    recall: number | null;
    data_mode?: string;
    note?: string;
  }[];
}

export interface PreflightCheckItem {
  id: string;
  label: string;
  status: "ok" | "warn" | "error";
  detail: string;
}

export interface PreflightResponse {
  ready: boolean;
  checks: PreflightCheckItem[];
  model_meta: ModelInspectInfo;
  source_meta: {
    video_count: number;
    sample_files: string[];
    opened?: boolean;
    fps?: number;
    width?: number;
    height?: number;
    total_frames?: number;
    duration_sec?: number | null;
    preview_jpeg_b64?: string;
    raw_preview_jpeg_b64?: string;
  };
}

export interface DatasetBox {
  id: string;
  class_id: number;
  x_center: number;
  y_center: number;
  width: number;
  height: number;
  source?: "manual" | "ai";
  conf?: number | null;
}

export interface DatasetRecord {
  id: string;
  name: string;
  description: string;
  classes: string[];
  created_at: string;
  updated_at: string;
  item_count: number;
  labeled_count: number;
  box_count: number;
  train_count: number;
  val_count: number;
}

export interface DatasetItemRecord {
  id: string;
  dataset_id: string;
  filename: string;
  image_path: string;
  width: number;
  height: number;
  split: "train" | "val";
  source_info: string;
  annotations: DatasetBox[];
  box_count: number;
  created_at: string;
}
