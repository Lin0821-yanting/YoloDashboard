# YoloDashboard 工作分解結構（WBS）與量化報告框架

## 1. 雙工作線職責拆分

### 工作線 A：推論引擎、規則與評估（後端／演算法）
| WBS | 項目 | 核心交付模組 | 驗證方式 |
| :--- | :--- | :--- | :--- |
| **A1** | 修復 5 項已證實缺陷（安全防護、暫停調參狀態、併發 Track ID 隔離、Run 設定快照、卡住狀態恢復） | `database.py`, `inference.py`, `runner.py`, `rules.py`, `main.py` | `test_a1_security_isolation_snapshot_and_paused_replay` |
| **A2** | 真實事件標註資料表與時間重疊評估模組（Precision / Recall / F1） | `database.py`, `engine/evaluation.py`, `routers/evaluation.py` | `test_a2_a3_a4_a6_eval_sweep_littering_and_export` |
| **A3** | 快取多組參數掃描與「重算 vs 重跑 YOLO」加速倍率實測 | `sweep_run_parameters()` | API 回傳 `total_sweep_ms` 與 `speedup_vs_yolo` |
| **A4** | 亂丟垃圾專用規則（人-物關聯、原地滯留、行人離開判定） | `rules/builtin.py` (`LitteringRule`) | `LitteringRule` 雙幀離合測試 + 28 支新北片段案例 |
| **A5** | 即時串流引擎強化（真實時間戳、非同步讀幀執行緒、Ring Buffer 存片） | `engine/runner.py` (`_AsyncStreamReader`, `_save_ring_buffer_clip`) | 實機串流測試 |
| **A6** | 不同跳幀倍率（1x / 2x / 3x / 5x）速度與召回率取捨基準 | `benchmark_run_strides()` + `/api/runs/{id}/benchmark` | API 回傳取捨對照表 |
| **A7** | 真實模型煙霧測試與 GitHub Actions CI 自動化檢核 | `test_real_yolo_smoke_when_weights_present`, `.github/workflows/ci.yml` | Push 後自動跑 pytest + Vite build |

### 工作線 B：介面、檢閱與使用者驗證（前端／UX）
| WBS | 項目 | 核心交付模組 | 對應後端依賴 |
| :--- | :--- | :--- | :--- |
| **B1** | 檢閱器標註模式（快捷鍵 `I / O` 標記 GT 起訖、時間軸 TP/FP/FN 顏色區分） | `BatchReviewCenter.tsx` | A2 (`/ground-truth`, `/evaluate`) |
| **B2** | 雙批次（Run A vs Run B）並排差異對比檢視 | `RunCompareModal.tsx` | A1 (`config_snapshot`) + `/runs/compare` |
| **B3** | 參數掃描與互動式 SVG PR 曲線（點擊圓點一鍵套用參數並重算） | `EvalSweepModal.tsx` | A3 (`/sweep`) + `/recompute` |
| **B4** | 規格書完整兌現：Hover Scrub 預覽、2×2 / 3×3 同步多宮格、燒錄框線 MP4 匯出 | `MultiGridWall.tsx`, `videos.py` | `/frame/{idx}`, `/export-annotated` |
| **B5** | 架構整理與維護性：URL 深層連結（`?tab=results&run=...&video=...&t=...`）、模組拆檔與 OpenAPI 檢核腳本 | `App.tsx`, `components/*.tsx`, `scripts/gen_openapi_types.py` | `/openapi.json` |
| **B6** | 使用者測試（5 位受測者實測完成時間與 SUS 可用性量表，對照傳統檔案總管逐一點擊） | 下方表格 | 全流程展示 |

---

## 2. 本機實測基準紀錄（環境：`CPU torch 2.3.0+cpu`）

| 實測項目 | 測試規模 | 實測數值 | 備註 |
| :--- | :--- | :--- | :--- |
| 範例偵測專案 (`v0.4.7`) | 2 支影片（共 96 幀，`imgsz=480, stride=2`） | `total_alerts = 1` (`demo_zone_entry.mp4`) | `demo_corridor_quiet.mp4 = 0` |
| 真實新北路口片段實戰 (`v0.6.0`) | 28 支片段（合計 `12,198` 幀，`imgsz=480`） | 篩出 **6 支異常影片、11 筆事件** | Playback JSON 約 587 KB，讀取 `205.6 ms` |
| 25 組參數掃描實測 (`POST /sweep`) | 28 支片段 × 25 組參數（共 `12,198` 幀快取） | 總掃描 **`5,866.2 ms`（單次平均 `234.65 ms`）** | 對比預估重跑 YOLO（`31,521.5 s`）加速 **`5,373.4x`** |
| 跳幀倍率基準 (`GET /benchmark`) | 28 支片段 (`1x / 2x / 3x / 5x`) | `1x: 9.7 FPS (100% 保留)` / `3x: 29.0 FPS (100% 保留)` / `5x: 48.4 FPS (90.9% 保留)` | 跳幀 3x 兼顧 3 倍推論速度與 100% 警報保留 |

---

## 3. WBS-B6 使用者測試紀錄表（5 位受測者實驗協議）

> 詳細操作流程、隨機交叉分組與 SUS 10 題量表計分公式，請參閱 **[實際測試流程步驟 (TESTING_GUIDE.md)](TESTING_GUIDE.md)**。  
> **測試任務**：給定同一批 10～28 支路口影片，找出「真正觸發異常的影片與開始秒數」並匯出事件紀錄。  
> **對照組（Baseline）**：使用 Windows 檔案總管逐一點開輸出影片檢視。  
> **實驗組（YoloDashboard）**：使用本平台「只看異常影片 + 時間軸紅塊 / Highlight + CSV 匯出」。

| 受測者編號 | 傳統總管耗時 (秒) | YoloDashboard 耗時 (秒) | 節省比例 | 任務正確率 | SUS 分數 (0–100) |
| :---: | :---: | :---: | :---: | :---: | :---: |
| P1 | _(待實測)_ | _(待實測)_ | - | - | - |
| P2 | _(待實測)_ | _(待實測)_ | - | - | - |
| P3 | _(待實測)_ | _(待實測)_ | - | - | - |
| P4 | _(待實測)_ | _(待實測)_ | - | - | - |
| P5 | _(待實測)_ | _(待實測)_ | - | - | - |
| **平均** | - | - | - | - | - |
