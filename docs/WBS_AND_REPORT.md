# YoloDashboard 工作分解結構（WBS）與量化實測報告（`v0.10.1`）

> 專案定位：**單人開發、按雙角色工作線規劃分工（後端演算法／推論引擎 vs 前端介面／檢閱驗證）**，所有實測數據均可透過 [`eval/`](../eval/README.md) 與後端單元／整合測試重現。

---

## 1. 雙工作線職責拆分（WBS）

### 工作線 A：推論引擎、規則與評估（後端／演算法）
| WBS | 項目 | 核心交付模組 | 驗證方式 |
| :---: | :--- | :--- | :--- |
| **A1** | 6 項缺陷修正：CORS 邊界、暫停保留 `rule_states_before`、並發 `session_key` 隔離、版本化不可變 `recompute`、重啟狀態復原、空白專案/瀏覽白名單/404/刪檔清理 | `database.py`, `inference.py`, `runner.py`, `rules.py`, `projects.py`, `runs.py`, `videos.py` | `test_a1_security_isolation_snapshot_and_paused_replay`、`test_audit_fixes_validation_cleanup_browse_404_h264_and_ast` |
| **A2** | 真實事件標註資料表、可攜式匯出匯入與時間重疊配對（`tIoU` / 瞬時窗落點） | `database.py`, `engine/evaluation.py`, `routers/evaluation.py` | `test_multi_rule_gt_and_sweep_isolation`、`test_academic_strict_tiou_and_spotting_matching` |
| **A3** | 快取網格參數掃描與純 YOLO 推論計時對照 | `sweep_run_parameters()`、`sweep_all_rules()` | API 回傳 `yolo_timing_source`、`total_sweep_ms` 與實測對比 |
| **A4** | 亂丟垃圾規則（人-物關聯、靜止、行人分離）＋ 28 支新北片段實證與類別限制度剖析 | `rules/builtin.py` (`LitteringRule`)、`eval/run_reproducible_eval.py` | `LitteringRule` 單元測試 ＋ 28 支實測稽核（COCO 限制見第 3 節） |
| **A5** | 即時串流強化：Wall-Clock 計時、獨立 `_AsyncStreamReader` 執行緒、H.264 Ring Buffer 存片 | `engine/runner.py`, `video_codec.py` | 本機程式架構與檔案寫入測試 |
| **A6** | 多倍率跳幀基準（`1x / 2x / 3x / 5x` 實測與快取降採樣識別） | `benchmark_run_strides()`、`eval/benchmark_real_strides.py` | 不回推低倍率（標記 `invalid_upsample`）與實機 `stride_benchmark.csv` |
| **A7** | 真實 `yolo11n.pt` 煙霧測試與 GitHub Actions CI（動態比對 `APP_VERSION` + OpenAPI 檢查） | `tests/test_engine_and_api.py`, `.github/workflows/ci.yml` | 16/16 pytest 通過 + `gen_openapi_types.py --check` |

### 工作線 B：介面、檢閱與契約整理（前端／UX）
| WBS | 項目 | 核心交付模組 | 對應後端依賴 |
| :---: | :--- | :--- | :--- |
| **B1** | 檢閱時間軸標註模式（`I / O` 設起訖、多規則隔離著色與 TP/FP/FN 顯示） | `BatchReviewCenter.tsx` | A2 (`/ground-truth`, `/evaluate`, `/export-gt`) |
| **B2** | 非破壞性版本重算與 `Run A vs Run B` 並排差異對比 | `RunCompareModal.tsx`, `BatchReviewCenter.tsx` | A1 (`recompute` 新版 + `config_snapshot`) |
| **B3** | 網格參數掃描與互動 SVG PR 分佈圖（區分實測／降採樣模擬／推估） | `EvalSweepModal.tsx` | A3 (`/sweep`, `/sweep-all`, `/benchmark`) |
| **B4** | Hover Scrub 封面預覽、2×2 / 3×3 同步多宮格、H.264 `avc1` 燒錄 MP4 匯出 | `MultiGridWall.tsx`, `videos.py`, `video_codec.py` | `/frame/{idx}`, `/export-annotated` |
| **B5** | URL 深層連結、元件拆檔、OpenAPI 契約與前端路由一致性檢核 | `App.tsx`, `scripts/gen_openapi_types.py` | `/openapi.json`, `client.ts` |

> 注：`影像工作台`（`ImageStudio`）自 `v0.7.2` 起功能凍結，僅作為單圖／單片與影像前處理輔助驗證工具。

---

## 2. 實機多倍率（1x / 2x / 3x / 5x）YOLO 效能與重算速度基準（全實測）

- **測試環境**：Windows 本機 CPU (`PyTorch 2.3.0+cpu`)，`imgsz = 480`，`conf = 0.25`，ByteTrack 追蹤。
- **測試片段**：3 支 2048×1536 新北實測片段合計 **929 幀（30.0 秒影像）**（含 2 支含行人陽性片段 `#15, #23` ＋ 1 支純車流陰性片段 `#12`）。
- **性質區分**：下表 8 列皆為 **實際跑完完整影格與解碼之「實測 (Measured)」數據**（分別統計純 `infer_frame` 耗時與含 MP4 解碼之端到端耗時，未做人工倍數推算）。

| 模型 | 跳幀倍率 | 性質 | YOLO 呼叫次數 | 純 YOLO 耗時 (s) | 端到端耗時 (s) | 純 YOLO 有效 FPS | 端到端有效 FPS | 快取重算耗時 (ms) | 觸發警報數 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `yolo11n.pt` | `1x` | **實測** | 929 | 57.87 | 66.91 | 16.05 FPS | 13.89 FPS | 26.91 ms | 2 |
| `yolo11n.pt` | `2x` | **實測** | 465 | 27.98 | 37.14 | 33.20 FPS | 25.01 FPS | 25.84 ms | 2 |
| `yolo11n.pt` | `3x` | **實測** | 311 | 16.60 | 24.68 | 55.97 FPS | 37.64 FPS | 27.04 ms | 2 |
| `yolo11n.pt` | `5x` | **實測** | 186 | 9.94 | 17.99 | 93.47 FPS | 51.63 FPS | 25.72 ms | 2 |
| `yolo11m.pt` | `1x` | **實測** | 929 | 191.08 | 198.56 | 4.86 FPS | 4.68 FPS | 33.77 ms | 3 |
| `yolo11m.pt` | `2x` | **實測** | 465 | 95.75 | 103.66 | 9.70 FPS | 8.96 FPS | 31.13 ms | 3 |
| `yolo11m.pt` | `3x` | **實測** | 311 | 65.01 | 73.20 | 14.29 FPS | 12.69 FPS | 35.25 ms | 3 |
| `yolo11m.pt` | `5x` | **實測** | 186 | 36.63 | 44.64 | 25.36 FPS | 20.81 FPS | 33.79 ms | 3 |

### 核心觀察（推論快取價值與瓶頸實證）
1. **重算 vs 重跑實測對比（929 幀）**：以 `yolo11m.pt (1x)` 為例，單次純 YOLO 耗時 `191.08 s`（端到端 `198.56 s`），讀取快取執行一次完整規則重算僅 `33.77 ms`，**實測單次對比加速 `5,658x`（以端到端計為 `5,880x`）**；若推廣至 25 組參數網格調參，快取總重算屬實測毫秒級，而重跑 25 次完整 YOLO（推估約 `~4,777 s / 1.3 小時`）成本過高難以互動調校。
2. **Amdahl 解碼瓶頸**：`yolo11n.pt` 在 `5x` 跳幀時純推論達 `93.47 FPS`，但 2048×1536 MP4 解碼固定佔約 `8 s`，使端到端有效吞吐收斂在 `51.63 FPS`。

---

## 3. 28 支新北監視片段之 18 / 10 切分量化評估結果（可重現於 `eval/`）

- **資料與授權聲明**：28 支新北街角（`三重區中正南路199號旁`）實測片段合計 **12,198 幀**，屬企業合作研究授權資料，不納入 Git；標註清單與可重現評估結果保存於 [`eval/gt_newtaipei_28.json`](../eval/gt_newtaipei_28.json) 與 [`eval/eval_results.json`](../eval/eval_results.json)。
- **嚴謹切分方式（無資料洩漏）**：依時間序切分為 **調參組（Tune Split，#1–#18，18 支：4 支陽性 / 14 支陰性）** 與 **保留測試組（Held-out Test Split，#19–#28，10 支：3 支陽性 / 7 支陰性）**；快取來自 Run `dd63c324`（`yolo11m.pt`, `imgsz=480`, `frame_stride=3`）。配對標準採嚴格時間重疊 `tIoU ≥ 0.5`。

### (1) `builtin.roi_zone`（警戒區行人侵入與停留）切分評估
| 資料切分 | 模型 / 規則參數 | 片段數 (陽性 GT 數) | TP / FP / FN | Precision | Recall | F1 | 單輪評估耗時 |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **調參組 (Tune 18)** | 25 組網格掃描最佳解：`min_conf=0.25, dwell=0.5s` | 18 (4) | `4 / 0 / 0` | `100.0%` | `100.0%` | `100.0%` | 25 組總掃描 `4,458.9 ms` (`178.4 ms`/組) |
| **測試組 (Test 10・凍結參數)** | 直接套用調參組凍結參數 (`min_conf=0.25, dwell=0.5s`) | 10 (3) | `1 / 1 / 2` | `50.0%` | `33.3%` | `40.0%` | `94.4 ms` |
| **全 28 支彙總（參考）** | 凍結參數 (`min_conf=0.25, dwell=0.5s`) | 28 (7) | `5 / 1 / 2` | `83.3%` | `71.4%` | `76.9%` | `286.1 ms` |

- **測試組失誤診斷（誠實誤差分析）**：
  1. 7 支純夜間/車流陰性片段全數通過（**`0 FP`，特異度 100%**）。
  2. `#23`（雙人背包行經 `zone_a`）精準命中（`tIoU = 0.90` -> `TP`）。
  3. **`#20` 漏報（FN）**：暴雨持白傘行人由上往下穿過 `zone_a`，因雨傘遮蔽且 `imgsz=480`，COCO `yolo11m` 全程未檢出 `person`。
  4. **`#24` 片段斷裂（1 FP + 1 FN）**：騎士騎白車停在 `zone_a` 左緣長達 `34.5 s`，模型僅前 `3.1 s` 辨識出 `person`，隨後坐姿目標失追導致與 `34.5 s` GT 重疊不足 `tIoU ≥ 0.5`。

### (2) `builtin.littering`（亂丟垃圾人-物分離規則）於 COCO 預訓練權重之稽核
- **實測結果**：在 `dd63c324` 全 28 支片段（`trash_classes="bottle,cup,backpack,handbag,suitcase"`）共產生 **`0` 次誤報警報**（`#10, #15, #23` 行人手提袋/背包隨身帶離，人-物分離計時器正常未誤觸）。
- **核心限制（為何仍無法靠通用 COCO 偵測街頭丟包）**：這 28 支路段片段中路旁塑膠垃圾袋不在 COCO 80 類別內（`bag / box / waste` 非 COCO 標籤），且無片段於拍攝期間丟棄 COCO 類別物品。因此規則邏輯雖能在有目標時正確過濾隨身攜帶物，實際場景仍須搭配自訂微調權重（訓練垃圾袋／棄置物類別）方可提升召回率。
