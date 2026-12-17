# YoloDashboard Studio (`v0.7.1`)

> YOLO 推論快取與規則邏輯除錯、量化評估與結果檢閱平台（[規格與開發書](專案開發書.md) · [架構決策](docs/DECISIONS.md) · [分工與數據報告](docs/WBS_AND_REPORT.md) · [實際測試流程](docs/TESTING_GUIDE.md) · [變更紀錄](CHANGELOG.md)）。

## 核心工程價值
1. **推論與規則解耦（Cache & Replay）**：YOLO 偵測與追蹤只需執行一次，所有影格結果落地為輕量 `.jsonl` 快取；後續修改門檻、停留秒數、ROI 或自訂 Python 規則時，整批重算僅需數十至數百毫秒，免去重複等待耗時的模型推論。
2. **量化評估與參數掃描（GT + PR 曲線）**：支援在檢閱時間軸標記真實事件（Ground Truth `I / O`），自動以時間重疊配對算出 `TP / FP / FN / Precision / Recall / F1`，並針對快取一次掃描數十組參數繪製 Precision-Recall 分佈與實測加速倍率。
3. **併發隔離與雙批次對比**：每個 Run 與 Quick-Video 皆使用獨立 YOLO Predictor/Tracker Session 與不可變 `config_snapshot`，確保暫停調參、歷史回放與 Run A vs Run B 對比結果完全一致。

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

## 測試與型別驗證

```powershell
# 後端單元、端到端 API 與煙霧測試
cd backend
.\.venv\Scripts\python.exe -m pytest -v tests\test_engine_and_api.py

# 前端嚴格型別檢查與生產建置
cd ..\frontend
npm run build
```

## 目錄結構
- `backend/app/engine/`：`inference.py`（Session 隔離推論）、`runner.py`（WS 控制、非同步串流讀幀與 Ring Buffer）、`cache.py`、`evaluation.py`（GT 評估、參數掃描、Run 對比、跳幀基準）。
- `backend/app/rules/`：`base.py` SDK、`builtin.py`（含 `ThresholdFilterRule`、`RoiZoneRule`、`LineCrossingRule`、`ObjectRelationRule`、`LitteringRule`）。
- `frontend/src/pages/`：`ProjectsPage`、`LiveStudio`、`BatchReviewCenter`（合併檢閱／標註／多宮格／PR 調參）、`ImageStudio`。
- `docs/`：`DECISIONS.md`、`WBS_AND_REPORT.md`、`TESTING_GUIDE.md`。
