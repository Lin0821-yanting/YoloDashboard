# Changelog

## [v0.2.0] - 2026-12-14
### Added
- **影片即時辨識整合至影像辨識室**：支援上傳影片檔（MP4 / AVI / MOV / MKV / WEBM）或連接 Webcam / RTSP，套用相同的預訓練 `det` / `seg` 模型與即時前處理濾鏡，並透過 WebSocket 串流支援暫停、單幀前後步進與倍速調整。
- **多張圖片批次上傳與總覽牆**：支援一次上傳或拖曳多張圖片同時進行辨識，新增「多圖總覽牆」檢視模式與全批次類別彙總統計。
- **影像前處理拖拉排序**：前處理濾鏡管線支援滑鼠拖拉（Drag-and-Drop）快速調整順序，影片即時串流中亦可同步更新濾鏡參數。

### Changed
- **優化結果區上方切換列**：改為圖示化分段切換列（辨識結果 / 前處理 / 三圖對比 / 多圖總覽），右側整合模型任務標籤、推論耗時 / 即時 FPS、多圖切換器與結果圖下載。
- **版本管理**：建立 `.gitignore` 與 `CHANGELOG.md`，納入 Git 版本控管並同步發布至 GitHub。

### Fixed
- **修正按下開始辨識後按鈕持續卡在「辨識中...」的問題**：將 OpenCV 前處理與 YOLO CPU 推論改為 FastAPI 背景執行緒池（`run_in_threadpool`）避免阻塞事件迴圈，並加入 `AbortController` 取消控制與 `finally` 狀態保證復原機制。

---

## [v0.1.1] - 2026-12-07
### Added
- 新增「基本 YOLO 影像辨識」頁面，支援預訓練 `det` / `seg` 模型與尺寸選擇及 11 種 OpenCV 影像前處理功能。

### Changed
- 全站介面重設為明亮高對比淺色配色主題。

---

## [v0.1.0] - 2026-12-04
### Added
- 初版釋出：FastAPI + Ultralytics + React MVP，涵蓋專案管理、Live Studio 即時邏輯除錯（`BaseRule` SDK 與熱重載）、JSONL 偵測快取免重跑重算、Batch Wall 總覽牆與 Review Queue 連續檢閱器。
