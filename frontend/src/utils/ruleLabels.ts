/** Shared human-readable labels, descriptions, and preset target class pills across Studio pages. */

export const PARAM_LABELS: Record<string, { label: string; hint: string }> = {
  target_classes: {
    label: "目標物件類別",
    hint: "多類別請用逗號分隔；留空表示偵測全部類別",
  },
  target_class: {
    label: "指定目標類別",
    hint: "輸入單一目標類別名稱",
  },
  primary_class: {
    label: "主體目標類別",
    hint: "例如：person (人員)、forklift (堆高機)",
  },
  required_class: {
    label: "必須配對類別",
    hint: "缺少此物件即計時警告（如 helmet / vest）",
  },
  person_class: {
    label: "行人主角類別",
    hint: "預設 person",
  },
  trash_classes: {
    label: "棄置／目標物類別",
    hint: "COCO 支援 bottle,cup,backpack,handbag,suitcase",
  },
  min_conf: {
    label: "最低信心門檻",
    hint: "過濾低可信度偵測 (0.10 ~ 0.95)",
  },
  dwell_seconds: {
    label: "最短停留觸發秒數",
    hint: "目標連續停留超過此秒數才發出警報",
  },
  abandon_seconds: {
    label: "棄置靜止秒數",
    hint: "人離開且物件靜止超過此秒數即觸發",
  },
  consecutive_frames: {
    label: "連續確認幀數 (防抖)",
    hint: "連續多幀出現才觸發，可避免單幀誤閃",
  },
  min_count: {
    label: "最少出現數量",
    hint: "畫面／區域內達到此數量時觸發",
  },
  max_count: {
    label: "上限警示數量",
    hint: "超過此人數或數量時觸發擁擠提醒",
  },
  min_area: {
    label: "最小目標框面積 (px²)",
    hint: "過濾遠處極小雜訊，0 代表不限制",
  },
  roi_name: {
    label: "綁定警戒區 (ROI)",
    hint: "選擇下方畫布已建立之區域名稱",
  },
  line_name: {
    label: "綁定虛擬越線",
    hint: "選擇下方畫布已建立之越線名稱",
  },
  direction: {
    label: "越線計數方向",
    hint: "同時計算進出，或只監測單一跨越方向",
  },
  iou_threshold: {
    label: "重疊率門檻 (IoU)",
    hint: "主體與配對物件框的最小重疊比例",
  },
  max_distance_px: {
    label: "配對最大距離 (px)",
    hint: "中心點距離上限，0 表示僅依重疊率判斷",
  },
  assoc_distance_px: {
    label: "人-物關聯半徑 (px)",
    hint: "建立人與攜帶物綁定關係的初始距離",
  },
  separation_px: {
    label: "分離判定距離 (px)",
    hint: "人員離開物件超過此距離視為分離",
  },
  stationary_px: {
    label: "物件靜止許容位移 (px)",
    hint: "遺留物在原地靜止的最大抖動像素",
  },
  anchor: {
    label: "座標判斷基準點",
    hint: "center 適合一般場景，bottom 適合貼地腳底區域判斷",
  },
};

export const COMMON_TARGET_CLASSES: { id: string; label: string }[] = [
  { id: "person", label: "行人 person" },
  { id: "car", label: "汽車 car" },
  { id: "motorcycle", label: "機車 motorcycle" },
  { id: "truck", label: "卡車 truck" },
  { id: "bus", label: "公車 bus" },
  { id: "bicycle", label: "單車 bicycle" },
  { id: "bottle", label: "瓶罐 bottle" },
  { id: "backpack", label: "背包 backpack" },
  { id: "handbag", label: "提袋 handbag" },
  { id: "helmet", label: "安全帽 helmet" },
];

export function formatRuleParamLabel(key: string): string {
  return PARAM_LABELS[key]?.label || key;
}

export function formatRuleParamHint(key: string): string {
  return PARAM_LABELS[key]?.hint || "";
}
