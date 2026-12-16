import { ProjectRuleConfig, RoiItem } from "../types";

export interface ProjectTemplate {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  recommendedModel: string;
  tracker: string;
  confThreshold: number;
  suggestedRoi?: { name: string; type: "polygon" | "line"; hint: string };
  defaultRois: RoiItem[];
  rules: ProjectRuleConfig[];
}

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  {
    id: "roi_intrusion",
    title: "警戒區侵入與停留警報",
    subtitle: "畫出危險或管制區域，有人進入並停留超過設定秒數就發出警報。",
    badge: "最常用",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.35,
    suggestedRoi: { name: "zone_a", type: "polygon", hint: "點擊畫面頂點畫出警戒多邊形，雙擊完成" },
    defaultRois: [
      {
        id: "zone_a",
        name: "zone_a",
        type: "polygon",
        points: [
          [0.2, 0.2],
          [0.8, 0.2],
          [0.8, 0.8],
          [0.2, 0.8],
        ],
        color: "#a855f7",
      },
    ],
    rules: [
      {
        rule_id: "builtin.roi_zone",
        enabled: true,
        params: {
          roi_name: "zone_a",
          target_classes: "person",
          min_conf: 0.35,
          dwell_seconds: 1.5,
          anchor: "center",
        },
      },
    ],
  },
  {
    id: "line_crossing",
    title: "出入口越線計數統計",
    subtitle: "在門口或車道畫一條虛擬線，自動計算進出方向的通過人數或車輛。",
    badge: "人流／車流",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.35,
    suggestedRoi: { name: "line_1", type: "line", hint: "點擊畫面兩點畫出虛擬越線線段" },
    defaultRois: [
      {
        id: "line_1",
        name: "line_1",
        type: "line",
        points: [
          [0.5, 0.15],
          [0.5, 0.85],
        ],
        color: "#f59e0b",
      },
    ],
    rules: [
      {
        rule_id: "builtin.line_crossing",
        enabled: true,
        params: {
          line_name: "line_1",
          target_classes: "person",
          min_conf: 0.35,
          direction: "both",
        },
      },
    ],
  },
  {
    id: "object_presence",
    title: "目標出現防抖警報",
    subtitle: "不用畫區域，只要畫面連續出現指定目標（如人、車輛）超過幾幀就提醒。",
    badge: "免畫區域",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.4,
    defaultRois: [],
    rules: [
      {
        rule_id: "builtin.threshold_filter",
        enabled: true,
        params: {
          target_classes: "person",
          min_conf: 0.4,
          min_area: 0,
          min_count: 1,
          consecutive_frames: 3,
        },
      },
    ],
  },
  {
    id: "ppe_helmet",
    title: "工地安全帽配戴檢查",
    subtitle: "檢查人員附近是否同時偵測到安全帽（需使用支援 helmet 類別之權重）。",
    badge: "工業安全",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.35,
    defaultRois: [],
    rules: [
      {
        rule_id: "builtin.object_relation",
        enabled: true,
        params: {
          primary_class: "person",
          required_class: "helmet",
          min_conf: 0.35,
          iou_threshold: 0.05,
          max_distance_px: 0,
          dwell_seconds: 1.5,
        },
      },
    ],
  },
  {
    id: "littering",
    title: "亂丟垃圾行為分析 (人-物分離)",
    subtitle: "追蹤行人與隨身物/垃圾袋，當物件被留置原地且人員離開時觸發警報。",
    badge: "環境執法",
    recommendedModel: "yolo11s.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.25,
    suggestedRoi: { name: "zone_a", type: "polygon", hint: "畫出要執法監控的路邊區域" },
    defaultRois: [],
    rules: [
      {
        rule_id: "builtin.littering",
        enabled: true,
        params: {
          person_class: "person",
          trash_classes: "bottle,cup,backpack,handbag,suitcase,bag,box,waste",
          roi_name: "",
          min_conf: 0.25,
          assoc_distance_px: 140,
          separation_px: 160,
          stationary_px: 25,
          abandon_seconds: 1.5,
        },
      },
    ],
  },
  {
    id: "pure_detect",
    title: "純視覺探索模式",
    subtitle: "不套用任何警報規則，單純即時觀看 YOLO 偵測框與追蹤 ID 表現。",
    badge: "快速看框",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.25,
    defaultRois: [],
    rules: [],
  },
];
