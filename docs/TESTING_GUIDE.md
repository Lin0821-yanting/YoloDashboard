# YoloDashboard 實際測試與可重現評估流程（`v0.11.1`）

本文件提供助教、評審與組員逐項驗證系統功能與重現量化數據之步驟。

---

## Step 0：啟動服務與健康檢查
1. 於專案根目錄開啟 PowerShell 執行：
   ```powershell
   .\start_platform.ps1
   ```
2. 瀏覽器開啟 `http://127.0.0.1:8000`（若曾開過舊版請按 `Ctrl + F5` 強制重整）。
3. **驗收點**：
   - 左側導覽側欄顯示 `VisionFlow v0.11.1`、六個編號工作區（`00 Studio 總覽`、`01 影像工作台`、`02 場景與規則`、`03 即時監控室`、`04 結果檢閱台`、`05 資料集標註`）與推論運算資源卡片。
   - 開啟 `http://127.0.0.1:8000/api/health` 回傳 `"status": "ok"`、`"version": "0.11.1"`。

---

## Step 1：自動化測試、H.264 匯出、安全邊界與契約驗證
1. 後端測試（含單元、端到端重算不覆寫快照、空白專案阻擋、刪除清理磁碟、瀏覽限制、`avc1` MP4 匯出、資料集標註工作台 E2E、真實 `yolo11n.pt` 煙霧測試）：
   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m pytest -v tests\test_engine_and_api.py
   ```
   - **驗收點**：`17 passed`（無 skipped 失敗）。
2. 前端型別檢查與生產建置：
   ```powershell
   cd ..\frontend
   npm run build
   ```
   - **驗收點**：`tsc -b && vite build` 零錯誤完成。
3. OpenAPI 契約與前端路徑一致檢查：
   ```powershell
   cd ..
   .\backend\.venv\Scripts\python.exe scripts\gen_openapi_types.py --check
   ```
   - **驗收點**：退出碼 `0`，確認 `docs/openapi_contract.json` 與 `frontend/src/api/client.ts` 路徑吻合。

---

## Step 2：一鍵範例建立與「即時監控室」暫停調參（WBS-A1）
1. 切至 **「場景與規則」** 分頁，點擊右上角 **「一鍵範例體驗」**（或複製專案將跳幀設為 `1x` 延長執行時間）。
2. 點擊 **「預檢」** -> **「開始辨識」** 自動跳至 **「即時監控室」**。
3. 推論中點擊底部 **「暫停」**，調整 `dwell_seconds`（例如 `0.8` 改為 `5.0` 再改回 `0.8`），並按 **「下一幀」** 確認累積狀態。
   - **驗收點**：暫停狀態保留先前累積停留時間（`rule_states_before`），框線顏色即時依新門檻更新；重啟後任何未完成之 `running` 任務會自動標記為 `interrupted`。

---

## Step 3：非破壞性版本重算、GT 標註與 Run A vs Run B 對比（WBS-A2, B1, B2）
1. 切至 **「結果檢閱台」**，選擇剛完成之批次或 28 支新北片段批次。
2. 開啟 **「標註 GT」**，以快捷鍵 **`I`**（設起點）／**`O`**（設終點）標記事件，並可透過 `GET/POST /api/runs/{id}/export-gt` 匯出／匯入可攜式 GT JSON。
3. 點擊 **「邏輯重算」**（或於「PR 曲線調參」點選任一參數組合套用）：
   - **驗收點**：系統保留原批次 (`Run A`) 的事件與 `config_snapshot` 完全不變，並產生一筆新版本 `Run B` (`mode=recompute`)；點擊 **「對比」** 可同時檢視兩者的設定差異與逐片事件增減。

---

## Step 4：多倍率真實 YOLO 基準與 H.264 MP4 匯出（WBS-A6, B4）
1. 開啟 **「PR 曲線調參」** -> **「跳幀速度基準」**，執行基準分析：
   - **驗收點**：表格明確標記 `source_stride`、`實測` / `降採樣模擬` / `不可回推` 狀態（`stride=3` 快取不會假造 `1x` 數據），且純推論計時不計入暫停等待時間。
2. 點擊工具列 **「匯出 MP4」** 下載 `annotated_*.mp4`：
   - **驗收點**：透過靜態 `libx264` 轉碼輸出 `avc1` (`yuv420p`) MP4，可直接於 Chrome / Edge 瀏覽器播放。

---

## Step 5：重現 Git 內建之 28 支實測評估（`eval/`）
```powershell
.\backend\.venv\Scripts\python.exe .\eval\run_reproducible_eval.py
```
- 詳細切分準則（18 支 `tune` / 10 支 `test` 保留組）、`builtin.roi_zone` 與 `builtin.littering` 數據及資料授權規範，請參閱 **[eval/README.md](../eval/README.md)** 與 **[WBS_AND_REPORT.md](WBS_AND_REPORT.md)**。
