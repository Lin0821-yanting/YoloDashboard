import type { RoiItem } from "../types";

/**
 * Return the next unused ROI / line name (`zone_a` -> `zone_b` -> ... -> `zone_z`,
 * or `line_1` -> `line_2` -> ...).
 */
export function getNextRoiName(rois: RoiItem[], type: "polygon" | "line"): string {
  const existing = new Set(rois.map((r) => r.name.trim()));
  if (type === "line") {
    let idx = 1;
    while (existing.has(`line_${idx}`)) {
      idx += 1;
    }
    return `line_${idx}`;
  }
  for (let code = 97; code <= 122; code += 1) {
    const candidate = `zone_${String.fromCharCode(code)}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
  }
  let idx = 1;
  while (existing.has(`zone_${idx}`)) {
    idx += 1;
  }
  return `zone_${idx}`;
}
