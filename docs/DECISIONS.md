# Architecture Decision Records (ADRs)

## ADR-01：將 YOLO 偵測結果快取為 `.jsonl` 並分離規則重算計時
- **背景**：在 CPU 環境對長片段或大量監視器影片重複執行 `yolo11m` 推論成本高；規則調參（信心門檻 `min_conf`、停留秒數 `dwell_seconds`、ROI 幾何）需要反覆嘗試數十組參數。
- **決策**：將每幀偵測結果（`frame_idx, t, cls_id, cls_name, conf, bbox, track_id`）寫入 `data/cache/<video_id>.jsonl`；重算與參數掃描只反序列化快取進行邏輯推演。
- **計時與區分**：`runner.py` 單獨累計純 YOLO `infer_frame()` 耗時 (`yolo_infer_ms`、`infer_calls`)，排除暫停等待與慢速播放 (`time.sleep`) 延遲；`benchmark_run_strides()` 若遇到 `frame_stride > 1` 的舊快取，不回推無資料的較密集倍率（標為 `invalid_upsample`），清楚區分「實測」與「降採樣模擬」。

## ADR-02：非破壞性版本化重算與 `config_snapshot` 快照保存
- **背景**：若僅存 `project_id` 或在原 Run 上原地覆寫 `recompute`，會導致歷史 Run A 的事件與設定快照遺失，進而使 `Run A vs Run B` 對比失真。
- **決策**：
  1. 每次執行儲存當時參數快照 `runs.config_snapshot_json`。
  2. 點擊「邏輯重算」或套用 PR 掃描參數時，`POST /api/runs/{id}/recompute` **建立一筆新 Run（`mode="recompute"`, `parent_run_id`）**，共讀唯讀 `.jsonl` 快取並複製 GT 標註至新 Run，原 Run 的 `events` 與 `config_snapshot` 保持完全不動。
  3. 推論中在 `LiveStudio` 暫停調參時，每幀進入規則前深拷貝 `rule_states_before` 保存於環狀緩衝，以便即時重演而不洗掉停留累計狀態（此為進行中 Session 的即時微調）。

## ADR-03：以 `session_key` 隔離併發執行的 YOLO Predictor / Tracker 實例
- **背景**：Ultralytics `model.track(..., persist=True)` 將追蹤狀態保存在 `model.predictor.trackers` 內部；若多個執行緒共用同一 `YOLO(path)` 實例，並發推論會互相覆寫或清除追蹤器狀態。
- **決策**：`YoloInferenceEngine` 以 `(resolved_path, session_key)` 隔離實例與鎖，並在 `finally` 中呼叫 `release_session(session_key)` 釋放。
- **已知特性**：Ultralytics 底層 `BaseTrack._count` 計數器為行程級共用，因此跨執行緒時 `track_id` 起始編號可能跳號，但同一執行緒內對每個目標仍保持一對一穩定追蹤，不影響規則停留或越線計數。

## ADR-04：即時串流 Wall-Clock 計時、獨立讀幀執行緒與瀏覽器相容 H.264 MP4 匯出
- **背景**：(1) 即時串流推論低於攝影機幀率時，用 `frame_idx / fps` 計時會使停留秒數漂移；(2) OpenCV 預設 `mp4v` 編碼無法在 Chrome / Edge `<video>` 原生播放。
- **決策**：
  1. 串流模式以獨立 `_AsyncStreamReader` 執行緒維持最新影格並以 `perf_counter()` 推進規則計時，搭配 `RingBuffer` 儲存觸發前片段。
  2. 匯出端 (`video_codec.py`) 透過隨附 `imageio-ffmpeg`（靜態 `libx264`）轉碼為 **`avc1` (`yuv420p` + `+faststart`) H.264 MP4**，確保瀏覽器與簡報軟體直接播放；檢閱端如遇舊版非 H.264 原始片仍保留 LRU 逐幀相容模式。

## ADR-05：自訂規則與檔案瀏覽的安全邊界設計（基本防呆 vs 邊界隔離）
- **誠實說明**：
  1. `rules.py` 的 AST 檢查（封鎖 `os/subprocess/socket/ctypes` 等匯入、`eval/exec/getattr/__import__` 呼叫與 dunder 屬性）屬於 **本機單機基本靜態防呆**，並非作業系統級行程隔離沙箱（OS Sandbox），僅信任本機開發者使用。
  2. 真正阻擋外部任意網站寫入規則或觸發 API 的防線為嚴格 **Localhost CORS 白名單**（非本機來源遭拒）。
  3. `/api/projects/utils/browse` 強制檢查 `_allowed_browse_roots()`，對工作區與授權媒體目錄以外路徑（例如 `C:\Windows`、`/etc`）一律回傳 `403`。

## ADR-06：契約驗證腳本與前端型別檢查機制
- `scripts/gen_openapi_types.py` 負責匯出 `docs/openapi_contract.json`，並透過 `--check` 比對前後端路由（`frontend/src/api/client.ts`）是否與 FastAPI OpenAPI 路徑一致；前端資料型別則由 [types.ts](file:///c:/Users/a0905/vibe-coding/YoloDashboard/frontend/src/types.ts) 配合 TypeScript `tsc -b` 嚴格模式檢查。
