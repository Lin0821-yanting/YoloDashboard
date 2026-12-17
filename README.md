# YoloDashboard Studio (`v0.11.1`)

> YOLO 推論快取與規則邏輯除錯、量化評估與結果檢閱平台（[規格與開發書](專案開發書.md) · [架構決策](docs/DECISIONS.md) · [分工與量化報告](docs/WBS_AND_REPORT.md) · [可重現評估資料](eval/README.md) · [驗收測試步驟](docs/TESTING_GUIDE.md) · [變更紀錄](CHANGELOG.md)）。

## 核心工程價值
1. **推論快取與非破壞性版本重算**：YOLO 偵測與追蹤僅需執行一次並落盤為 `.jsonl` 快取；修改門檻、停留秒數、ROI 或自訂 Python 規則後，`POST /api/runs/{id}/recompute` 僅需約數十至數百毫秒即可產出一筆**新版本 Run（保留原 Run 快照與事件不動）**，直接支持 `Run A vs Run B` 差異對比。
2. **切分評估與參數網格掃描**：支援檢閱時間軸標註真實區間（Ground Truth `I / O`），以時間重疊配對（tIoU / 動作瞬時窗）算出 `TP / FP / FN / Precision / Recall / F1`，並對快取執行網格掃描繪製 Precision-Recall 分佈圖與包絡面積（Grid-PR AUC）。
3. **併發 Session 隔離與瀏覽器相容輸出**：每個執行任務使用獨立 YOLO Predictor/Tracker Session，並透過 `imageio-ffmpeg` (`libx264`) 匯出瀏覽器可直接播放的 `avc1` H.264 MP4；`影像工作台` 提供基礎圖片/快速影片視覺化前處理與推理流程。

---

## 本機重現與安裝步驟（Windows / macOS / Linux）

### 1. 後端環境建立
需安裝 **Python 3.10+** 與 **Node.js 18+**。

```powershell
# 於專案根目錄執行（Windows PowerShell）
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install --upgrade pip
# (可選) 若有 NVIDIA GPU，請先安裝對應 CUDA 版 PyTorch，例如 cu121：
# .\backend\.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

```bash
# macOS / Linux
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
```

> 註：`requirements.txt` 已含 `imageio-ffmpeg`，無須額外手動安裝系統 `ffmpeg` 即可匯出瀏覽器相容 H.264 MP4。

### 2. 前端建置
```powershell
cd frontend
npm install
npm run build
cd ..
```

### 3. 一鍵啟動平台
Windows 可直接執行：
```powershell
.\start_platform.ps1
```
或手動啟動後端（自動掛載 `frontend/dist` 靜態資產）：
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
開啟瀏覽器前往 `http://127.0.0.1:8000`。

---

## 測試、契約檢查與可重現評估

```powershell
# 1. 後端單元、端到端 API、安全防呆與真實 YOLO 煙霧測試
cd backend
.\.venv\Scripts\python.exe -m pytest -v tests\test_engine_and_api.py

# 2. 前端嚴格 TypeScript 檢查與生產建置
cd ..\frontend
npm run build

# 3. 驗證 OpenAPI 契約與前端 API 路徑一致性
cd ..
.\backend\.venv\Scripts\python.exe scripts\gen_openapi_types.py --check

# 4. 重現 28 支新北實測片段之 18/10 切分量化評估（需本機快取）
.\backend\.venv\Scripts\python.exe eval\run_reproducible_eval.py
```

## 目錄結構
- `backend/app/engine/`：`inference.py`（Session 隔離推論）、`runner.py`（WS 控制與純推論計時）、`cache.py`、`evaluation.py`（GT 配對評估、參數掃描、Run 對比與跳幀基準）、`video_codec.py`（H.264 `avc1` 轉碼匯出）。
- `backend/app/rules/`：`base.py` SDK、`builtin.py`（含 `ThresholdFilterRule`、`RoiZoneRule`、`LineCrossingRule`、`ObjectRelationRule`、`LitteringRule`）。
- `frontend/src/pages/`：`ProjectsPage`、`LiveStudio`、`BatchReviewCenter`、`ImageStudio`（已功能凍結作輔助驗證工具）。
- `eval/`：`gt_newtaipei_28.json`、`run_reproducible_eval.py`、`benchmark_real_strides.py`、`eval_results.json`、`stride_benchmark.csv`。
- `docs/`：`DECISIONS.md`、`WBS_AND_REPORT.md`、`TESTING_GUIDE.md`、`openapi_contract.json`。

## 安全邊界與資料授權聲明
- **安全邊界**：自訂規則編輯器之 AST 檢查屬基本防呆（非 OS 級行程沙箱）；外部瀏覽器跨站阻擋由嚴格本機 CORS 白名單保證；目錄瀏覽 `/utils/browse` 僅限授權工作區與專案媒體資料夾。
- **資料授權**：28 支新北路段監視片段來自企業合作實測授權資料，僅用於本機驗證，**不納入 Git 版控**；展示截圖須依規範遮蔽行人臉部與車牌。
