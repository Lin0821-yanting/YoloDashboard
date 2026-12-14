# YoloDashboard (`v0.2.0`)

YOLO 影像與影片即時辨識、邏輯除錯與批次檢閱平台。

## 主要功能
- **影像辨識 (圖 / 影)**：支援單張／多張圖片批次辨識與影片／攝影機即時辨識，可選擇預訓練 `det` / `seg` 模型與大小（`n / s / m / l / x`）或本機 `.pt`，並搭配可拖拉排序的 11 種 OpenCV 前處理管線（高斯模糊、銳化、侵蝕、膨脹、CLAHE 等）。
- **專案與即時邏輯除錯室**：整合 `BaseRule` Python SDK 與熱重載，於辨識過程即時顯示邏輯變數、ROI 侵入與警報日誌，支援暫停與單幀步進。
- **批次總覽牆與連續檢閱器**：支援異常篩選、JSONL 偵測快取「改邏輯免重跑 YOLO 重算」、Canvas 疊加與快捷鍵連播。

## 快速啟動

```powershell
cd c:\Users\a0905\vibe-coding\YoloDashboard
.\start_platform.ps1
```
於瀏覽器開啟 `http://127.0.0.1:8000`。

## 版本紀錄
請參閱 [CHANGELOG.md](CHANGELOG.md)。
