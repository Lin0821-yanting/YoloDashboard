import { ProjectRuleConfig, RoiItem } from "../types";

export interface ProjectTemplate {
  id: string;
  industry: string;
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
    industry: "倉儲・安防・機房",
    title: "禁區侵入與停留警報",
    subtitle: "畫出危險機台或管制區域，人員進入並停留超過門檻秒數立即觸發警報。",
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
    industry: "智慧零售・展場・門禁",
    title: "出入口雙向人流統計",
    subtitle: "在出入口畫一條虛擬線，即時統計進入 (A→B)、離開 (B→A) 與場內淨人數。",
    badge: "商業分析",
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
    id: "traffic_parking_flow",
    industry: "智慧交通・停車場管理",
    title: "違停停留＋車流越線雙規則",
    subtitle: "同時監控禁停紅線車輛滯留，並透過越線統計車道進出流量。",
    badge: "複合規則",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.3,
    suggestedRoi: { name: "zone_a", type: "polygon", hint: "請繪製違停區 zone_a 與車流線 line_1" },
    defaultRois: [
      {
        id: "zone_a",
        name: "zone_a",
        type: "polygon",
        points: [
          [0.15, 0.4],
          [0.6, 0.4],
          [0.6, 0.85],
          [0.15, 0.85],
        ],
        color: "#a855f7",
      },
      {
        id: "line_1",
        name: "line_1",
        type: "line",
        points: [
          [0.65, 0.2],
          [0.65, 0.9],
        ],
        color: "#f59e0b",
      },
    ],
    rules: [
      {
        rule_id: "builtin.roi_zone",
        enabled: true,
        params: {
          roi_name: "zone_a",
          target_classes: "car,motorcycle,truck",
          min_conf: 0.35,
          dwell_seconds: 3.0,
          anchor: "center",
        },
      },
      {
        rule_id: "builtin.line_crossing",
        enabled: true,
        params: {
          line_name: "line_1",
          target_classes: "car,motorcycle,truck",
          min_conf: 0.35,
          direction: "both",
        },
      },
    ],
  },
  {
    id: "ppe_helmet",
    industry: "製造產線・工地職安",
    title: "工安安全帽／防護配戴檢查",
    subtitle: "檢查人員附近是否配戴安全帽（建議搭配含 helmet 類別之自訂訓練權重）。",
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
    id: "object_presence",
    industry: "產線巡檢・全畫面防抖",
    title: "目標出現防抖警報（免畫區域）",
    subtitle: "不需標記 ROI，只要目標連續多幀穩定出現超過門檻即提醒。",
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
    id: "littering",
    industry: "市政環保・公共安全",
    title: "亂丟物品行為分析 (人-物分離)",
    subtitle: "追蹤行人與物件距離，當物件被留置靜止且人員離開時觸發（特殊垃圾袋需專用權重）。",
    badge: "環境執法",
    recommendedModel: "yolo11s.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.25,
    suggestedRoi: { name: "zone_a", type: "polygon", hint: "畫出監控區域（選填）" },
    defaultRois: [],
    rules: [
      {
        rule_id: "builtin.littering",
        enabled: true,
        params: {
          person_class: "person",
          trash_classes: "bottle,cup,backpack,handbag,suitcase",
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
    industry: "通用快速檢視",
    title: "純 AI 偵測與追蹤探索",
    subtitle: "不套用警報邏輯，直接檢視模型辨識框、類別名稱與追蹤 ID 穩定度。",
    badge: "快速看框",
    recommendedModel: "yolo11n.pt",
    tracker: "bytetrack.yaml",
    confThreshold: 0.25,
    defaultRois: [],
    rules: [],
  },
];
