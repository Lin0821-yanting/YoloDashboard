# Architecture Decision Records (ADRs)

## ADR-01：為何將 YOLO 偵測結果快取為 `.jsonl` 再進行規則重算？
- **背景**：單次對 28 部監視器影片（約 16,000+ 幀）跑一次 `yolo11m` 在 CPU 環境需耗時數十分鐘；實務調校規則參數（例如信心門檻 `min_conf` 與停留秒數 `dwell_seconds`）通常需要反覆修改數十次。
- **決策**：將每幀偵測結果（`frame_idx, t, cls_id, cls_name, conf, bbox, track_id`）逐行寫入 `data/cache/<video_id>.jsonl`；`recompute` 與參數掃描直接反序列化該快取進行純邏輯重跑。
- **取捨**：多佔用少量磁碟文字空間，換取數十倍至數百倍的調參迭代速度，並讓 PR 曲線與跳幀召回基準分析能即時完成。

## ADR-02：每個 Run 儲存不可變 `config_snapshot` 與暫停前幀狀態 `rule_states_before`
- **背景**：若僅存 `project_id`，使用者事後修改專案規則或 ROI，重看歷史 Run 的時間軸紅塊（已存 DB `events`）會與當下讀取新專案算出來的疊加框前後矛盾；此外，暫停時調整規則參數若用空白 `rule_states = {}` 重算當前幀，會抹除先前累積的停留秒數或連續幀計數。
- **決策**：建立 Run 時深拷貝寫入 `runs.config_snapshot_json`（且重算時同步更新）；推論每幀進入 `evaluate_rules_on_frame` 前深拷貝保留 `rule_states_before` 於即時歷史環緩衝中，暫停調參即從該幀的進入狀態重新推演。

## ADR-03：以 `session_key` 隔離併發執行的 YOLO Predictor / Tracker 實例
- **背景**：Ultralytics `model.track(..., persist=True)` 將 ByteTrack/BoT-SORT 狀態存在 `model.predictor.trackers` 內部；若多個 Run 或快速影片工作台共用同一個 `YOLO(path)` 物件，並發推論會互相覆寫 `track_id` 甚至因 `reset_tracker` 導致另一任務崩潰或丟失追蹤。
- **決策**：`YoloInferenceEngine` 以 `(resolved_path, session_key)` 隔離實例與鎖，並在 `finally` 中呼叫 `release_session(session_key)` 釋放記憶體。

## ADR-04：即時串流 Wall-Clock 計時、非同步讀幀執行緒與雙軌播放相容方案
- **背景**：(1) RTSP/Webcam 若推論速度低於攝影機 FPS，以 `frame_idx / fps` 當時間戳會使停留秒數計時嚴重漂移；(2) OpenCV `mp4v` 編碼雖全平台可寫，但 Chrome HTML5 `<video>` 無法原生解碼非 H.264 串流。
- **決策**：串流模式以獨立 `_AsyncStreamReader` 執行緒維持最新影格並以實際時間（`perf_counter() - stream_t0`）推進規則計時，搭配 `RingBuffer` 儲存觸發片段；檢閱端優先使用原生 Range `<video>`，一旦瀏覽器回報解碼錯誤即自動切換至 `/api/videos/{id}/frame/{idx}` LRU 快取逐幀相容播放。
