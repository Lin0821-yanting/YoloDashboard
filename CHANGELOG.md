# Changelog

## [v0.11.2] - 2026-12-18
### Changed
- **資料集標註工作台排版精簡與真全螢幕專注模式（`DatasetStudio.tsx`）**：
  - **真全螢幕標註模式（`[F]` / `放大標記區`）**：將原本受限於左側側欄與卡片框內的放大模式升級為 **`fixed inset-0 z-50` 滿版燈箱工作區**（`100vw × 100vh`），搭配單條深色 HUD 工具列與極小邊距影像舞台，大幅增加標記可視面積，並支援 `Esc` 快捷退出全螢幕。
  - **重整常態三欄排版與工具列層級**：將格線改為 `224px` 左欄 ＋ 自適應寬中央畫布 ＋ `248px` 右欄，並將畫布工具區拆分為「工具/縮放/動作」與「類別畫筆/Split 切分/換張」兩條整齊橫列、移除遮擋圖片左上角的標籤徽章並微縮 BBox 標籤尺寸，消除按鈕散亂換行與視覺擁擠感。

## [v0.11.1] - 2026-12-18
### Fixed & Changed
- **資料集標註畫布調整框修復與放大操作（`DatasetStudio.tsx`）**：
  - 修復畫完框儲存後立即清除 `selectedBoxId` 導致控制點消失的問題，並改採 `window` 層級指標事件追蹤＋最上層 **8 向縮放控制點**（四角 `nw/ne/sw/se`＋四邊 `n/s/e/w` 加大透明感應熱區），畫完或點選框即可直接拖拉調整大小。
  - 新增 **「放大標記區 (`[F]`)」一鍵展開畫布** 與 **縮放檢視控制（`50%～350%`、`Ctrl + 滾輪` 縮放、自動置中捲動）**，方便精細框選高解析度影片與遠距小目標。
- **聚焦純手動標註與自訂 `Train / Val / Test` 比例切分（`DatasetStudio.tsx`, `routers/dataset.py`, `database.py`）**：
  - 移除 AI 自動預標註流程與相關介面/端點，精簡標註操作動線。
  - 新增 **自訂 `Train / Val / Test` 比例切分**（`POST /api/datasets/{id}/auto-split` 支援三組權重／百分比＋最大餘額法精準分配與預設組合），單張圖片與左側清單同步支援 `Train / Val / Test` 標籤，匯出 YOLO ZIP 時自動建立對應 `images/test`、`labels/test` 與 `data.yaml` 的 `test` 路徑。

## [v0.11.0] - 2026-12-18
### Added
- **YOLO 資料集標註工作台（`DatasetStudio.tsx`, `routers/dataset.py`, `database.py`）**：
  - **左側導覽新增 `05 資料集標註`（`App.tsx`, `StudioHomePage.tsx`）**：提供資料集建立、預設行業類別套用（環境清潔／工地職安／交通運輸／零售門店）與詞典動態增刪改名（含類別刪除時自動重映射現有標註框 `class_remap`）。
  - **多元素材匯入**：支援多圖批量上傳（JPG/PNG/BMP/WEBP）與直接從已完成執行批次（Run）的影片依秒數間隔或異常區間擷取影格存入資料集。
  - **互動式 BBox 標註畫布與 AI 自動預標註**：精準 `ResizeObserver` 同步座標 SVG 畫布，支援左鍵拖拉畫框（`W`）、拖移與四角縮放調整（`V`）、快捷鍵切換類別（`1-9`）、沿用前張標註框（`C`）、刪除框（`Delete`），並可呼叫現有 YOLO 模型一鍵自動預標註單張或全部未標圖片（`POST /api/datasets/{id}/prelabel`）。
  - **Train/Val 切分與標準 YOLO ZIP 匯出**：支援 `80/20` 一鍵切分與單張 `train`/`val` 切換，一鍵下載完整 Ultralytics 訓練結構 ZIP（`images/train`, `images/val`, `labels/train`, `labels/val`, `data.yaml`, `classes.txt`，含 RFC 5987 中文檔名相容標頭）。
  - **端到端後端整合測試（`test_dataset_annotation_studio_e2e`）**：涵蓋驗證阻擋、圖片與影片影格匯入、AI 自動預標＋自動發現新類別、類別重映射、YOLO ZIP 內容校驗與刪庫磁碟清理（17 passed）。

## [v0.10.1] - 2026-12-18
### Changed
- **結果檢閱台動態多軌時間軸（`BatchReviewCenter.tsx`）**：
  - 將原本寫死三軌的檢閱時間軸升級為依 `config_snapshot.rules` 啟用規則、本片觸發事件規則與 GT 標籤自動展開的 **動態 N+1 軌時間軸**（`N 條規則預測軌 + 1 條分色 GT 對照軌`）。
  - 查表式統一所有內建規則與自訂 Python 規則（`RULE_APPEARANCE_PRESETS`＋`EXTRA_RULE_PALETTES`＋`api.listRules()` 規則名稱對照），統一處理區間長條與瞬間點事件（如 `builtin.line_crossing` 或 `< 0.15s`），並於左側軌道欄提供一鍵單規則篩選與 `✕ 顯示全部` 還原按鈕。
  - GT 對照軌依事件長度由長到短層疊排序，避免短區間或瞬間 GT 被長區間遮蔽，並於切換執行批次時自動重設不存在的規則篩選。

## [v0.10.0] - 2026-12-17
### Changed
- **Precision Optical Studio 視覺架構全面革新（介面層無膨脹純重構）**：
  - **Floating Left Command Rail（`App.tsx`, `index.css`, `index.html`）**：捨棄傳統水平頂欄，改採「浮動左側光學指揮側欄」（編號 `00`～`04` 工作區＋深藍鈷光高亮指示＋GPU/CPU 算力遙測停駐卡＋RWD 行動端緊湊頂欄），基底換為暖灰白光學點陣微光畫布（`#F1F4F9`）。
  - **Bento Studio 總覽中心（`StudioHomePage.tsx`）**：新增預設首頁工作台，一覽專案／批次／警報統計、四大功能入口卡片、7 大跨行業範本一鍵載入入口與最近執行批次捷徑。
  - **Optical Spine 管線軌道與 Viewfinder HUD 視窗（`ProjectsPage.tsx`, `ImageStudio.tsx`, `ViewfinderReticles.tsx`, `ImageOutputStage.tsx`, `LiveStudio.tsx`, `RoiEditorPanel.tsx`, `BatchReviewCenter.tsx`）**：流程編輯器改採左側垂直光學主軸＋編號里程碑節點，所有影像／串流／ROI／檢閱黑箱畫布全面加上角落光學準星（`ViewfinderReticles`）與霧面深色狀態徽章，後端 API 與現有核心邏輯零破壞、零冗餘擴張。

## [v0.9.0] - 2026-12-17
### Changed
- **跨行業易用性與全站 Studio Glass 視覺統一改版**：
  - **跨行業場景範本庫（`projectTemplates.ts`, `ProjectsPage.tsx`）**：新增視覺化「行業範本庫」卡片選單，涵蓋 **倉儲禁區安防、零售人流統計、交通違停＋車流雙規則、工地／廠區安全帽檢查、產線防抖、環境亂丟物稽查與純偵測探索** 7 大跨產業工作流；流程畫布各步驟加入「✓ 已就緒／待設定／⚠ 缺 ROI」即時檢核徽章。
  - **無門檻參數編輯與一鍵類別膠囊（`ruleLabels.ts`, `WorkflowInspector.tsx`）**：提供雙語直覺中文標籤、常見目標類別快捷選取按鈕（行人/汽機車/背包/瓶罐/安全帽），以及未畫 ROI 警示一鍵跳轉畫布按鈕。
  - **即時監控室現代化改版（`LiveStudio.tsx`）**：全面對齊 Studio Glass 設計語系、修正空狀態提示並內建現有專案快速啟動清單、即時規則指標 KPI 條（偵測數／FPS／觸發事件），以及暫停調參的中文下拉與標籤化介面。
  - **結果檢閱台可攜式 GT 與溯源（`BatchReviewCenter.tsx`, `RunCompareModal.tsx`）**：新增瀏覽器直接「匯出 GT JSON」與「匯入 GT JSON」（相容 `eval/gt_newtaipei_28.json` 格式）、重算版本顯示 `衍生自 #parent · 對比原版` 捷徑，以及頂部交互式「4 步驟使用指南」彈窗（`App.tsx`）。

## [v0.8.0] - 2026-12-17
### Fixed
- **非破壞性版本重算（保留不可變快照）**：重構 `POST /api/runs/{id}/recompute`，每次重算改為建立一筆新 `recompute` Run（記錄 `parent_run_id`）並複製 GT 標註至新版本，不再覆寫原始 Run 的事件與 `config_snapshot`，確保 `Run A vs Run B` 差異對比完整成立。
- **系統完整性與邊界修正**：
  - 禁止建立空白專案名稱/模型/路徑（`POST /api/projects` 回傳 `422`、`PATCH` 回傳 `400`）。
  - 刪除專案（`DELETE /api/projects/{id}`）同步清除未共用之磁碟快取 `.jsonl`、縮圖 `.jpg`、匯出 `.mp4` 與專案上傳資料夾。
  - `/api/projects/utils/browse` 改採授權工作區與已註冊媒體目錄白名單，拒絕瀏覽系統路徑（例如 `C:\Windows` 回傳 `403`）。
  - `GET /api/runs/{id}/videos` 針對不存在之 `run_id` 正確回傳 HTTP `404`。
  - 加嚴自訂規則編輯器 AST 基本防呆（封鎖 `os`/`sys`/`pathlib`/`importlib`/`getattr` 與 dunder 屬性存取，並於文件明確區分基本靜態防呆與 CORS 邊界）。
- **瀏覽器原生可播 H.264 MP4 匯出**：新增 `backend/app/engine/video_codec.py` 與 `imageio-ffmpeg` 相依，匯出標註影片（`/export-annotated`）、快速影片與串流 Ring Buffer 轉碼為 `avc1` (`yuv420p` + `+faststart`) MP4。
- **真實推論計時與跳幀基準修正**：`runner.py` 單獨累計純 YOLO 耗時 `yolo_infer_ms`（排除暫停／慢速延遲）；`benchmark_run_strides()` 正確識別舊快取 `source_stride`（不再把 `3x` 快取假標成 `1x`），UI 明確標示「實測／降採樣模擬／不可回推」。
- **CI 與 OpenAPI 檢查修復**：`test_engine_and_api.py` 改比對 `APP_VERSION` 不再寫死版本號；`.github/workflows/ci.yml` 下載快取 `yolo11n.pt` 使真實 YOLO 煙霧測試生效，並執行 `scripts/gen_openapi_types.py --check`。

### Added & Verified
- **可重現 28 支新北片段量化基準 (`eval/`)**：建立 `eval/gt_newtaipei_28.json`、`eval/run_reproducible_eval.py` 與 `eval/benchmark_real_strides.py`；實作 `18` 調參組 / `10` 保留測試組嚴謹切分驗證，並以 `yolo11n.pt` 與 `yolo11m.pt` 實測 `1x / 2x / 3x / 5x` 純推論與端到端效能表；刪除報告中空白未測之 SUS 空表並校正所有文件措辭。

## [v0.7.2] - 2026-12-17
### Changed
- **影像工作台（`ImageStudio`）視覺化 Workflow 重構**：比照專案頁面改版為與之一致的三欄式視覺化 AI Workflow 工作流介面：
  - **左側可搜尋積木庫（`ImageWorkflowPalette.tsx`）**：收錄「影像／串流來源（多張圖片 / 影片 / Webcam·RTSP）」、「11 項 OpenCV 影像前處理濾鏡」、「YOLO 模型積木（官方預設與本地 `.pt`）」，支援直接拖曳至中央管線或一鍵 `+` 加入。
  - **中央 3 步驟連接管線（`ImageStudio.tsx`）**：`1. 輸入來源` ↓ `2. 影像前處理管線` ↓ `3. YOLO AI 模型與門檻`，點擊節點即可展開專屬參數面板，前處理積木支援拖曳排序與啟停開關。
  - **右側清潔視覺化輸出畫布（`ImageOutputStage.tsx`）**：完整保留多圖總覽切換（支援類別過濾與原圖/前處理/偵測/三圖對比切換）、點擊物件放大聚光燈（`DetectionSpotlightOverlay`）、影片即時串流 ETA 進度條與暫停/重播時間軸，以及結果圖/MP4 下載與底部物件明細互動抽屜。

## [v0.7.1] - 2026-12-17
### Added
- **三欄分色軌道時間軸與規則過濾（`BatchReviewCenter`）**：
  - 將 ROI 停留（紫色）、人流越線（琥珀橘）與 GT 真實標註分列呈現於三層可視軌道與左側事件卡，支援 `[全部]` / `[ROI 停留]` / `[人流越線]` 一鍵過濾檢閱與 GT 標註。
- **學術級評估準則與全規則並列 PR 分析（`evaluation.py` / `EvalSweepModal`）**：
  - 區間型事件採用 **嚴格時間重疊率 tIoU**（預設 `tIoU ≥ 0.5, ±0.0s`，不再以容許視窗寬容湊數），越線瞬時事件採用 **Action Spotting 視窗判定**，並計算每條規則的 Interpolated AP、`mean_tiou` 與每筆事件匹配指標。
  - 新增 `POST /api/runs/{run_id}/sweep-all` 與「全規則並列 PR」視窗，一次同時繪製 ROI 與越線兩條獨立 PR 曲線與計算 Macro-AP / Macro-F1。

## [v0.7.0] - 2026-12-17
### Added
- **視覺化 AI Workflow 流程編輯器 (`ProjectsPage` / `WorkflowPalette` / `WorkflowInspector`)**：
  - 將「場景與規則」重構為三欄式極簡 Workflow Studio：左側提供「可用功能積木庫」（輸入來源、11 種 OpenCV 前處理濾鏡、ROI／越線標記、規則邏輯與自訂 `.py`），支援拖拉串接或點擊加入，右側僅聚焦顯示所選節點的參數微調與畫布。
- **專案影片影像前處理管線 (`preprocess_ops`)**：
  - 專案與執行快照新增 `preprocess_ops` 設定，共用心臟函式 `apply_image_pipeline` 於逐幀送入 YOLO 推論前套用 CLAHE、高斯模糊、銳化、亮度對比、灰階、形態學等運算，並支援「原始 vs 前處理後」即時並排預覽。
- **多規則同時 GT 標註與掃描隔離（`evaluate_run` & `sweep_run_parameters`）**：
  - 「結果檢閱台」支援切換 `ROI 停留`／`人流越線`／`通用` 標註類別、一鍵標記越線瞬間（±0.5s）與即時修改既有 GT 分類（`PATCH /api/ground-truth/{gt_id}`）。
  - 評估與 PR 參數掃描嚴格依目標規則隔離計算（不再讓其他並行規則拉高 Recall 至 100%），並動態依據專案 `conf_threshold` 與目前規則門檻展開掃描網格，支援自訂逗號分隔網格與重疊群集 PR 曲線。
- **ROI / 越線自動遞增命名與雙向同時人流計數**：
  - 完成繪製 `zone_a` / `line_1` 後自動遞增下一個名稱（`zone_b` / `line_2`），`LineCrossingRule` 雙向模式同步統計並顯示 `entering`、`leaving` 與 `net_count`。

### Fixed
- **即時監控室暫停調參穩定性**：
  - `RunSession.update_rule_params` 同步寫回 SQLite，且 `reload_rules` 保留微調參數與既有累計狀態；加入按鈕 `<span>` 與穩定 `key`、網址 `?tab=live&run=...` 同步，修復 `insertBefore` 渲染異常。

---

## [v0.6.0] - 2026-12-17
### Added
- **工作線 A2 + B1：真實事件標註（Ground Truth）與量化評估引擎**：
  - 檢閱播放器新增「標註 GT」模式與快捷鍵 `I`（設起點）／`O`（設終點儲存），自動比對預測區間與真實區間算出 `TP / FP / FN / Precision / Recall / F1`，並於時間軸上以綠色 (`TP`)、紅色 (`FP`)、黃底 (`FN`) 區分呈現。
- **工作線 A3 + B3：快取參數掃描、互動式 PR 曲線與加速倍率實測**：
  - 新增 `POST /api/runs/{id}/sweep` 與 `EvalSweepModal`，直接讀取快取 `.jsonl` 一次測試多組參數組合、繪製 SVG Precision-Recall 分佈圖、計算實測重算加速倍率，並支援點擊一鍵套用最佳參數重算。
- **工作線 A4：亂丟垃圾專用規則（`builtin.littering`）**：追蹤行人與垃圾袋/瓶罐等物件關聯、原地滯留時間與行人離去事件，並加入專案範本庫。
- **工作線 B2 + B4 + B5：雙批次差異對比、多宮格 Hover Scrub、燒錄 MP4 匯出與深層網址同步**：
  - `RunCompareModal` 支援兩組 Run（含各自不可變設定快照）並排差異比對。
  - `MultiGridWall` 支援卡片移動 Hover Scrub 預覽與 `2×2` / `3×3` 同步多宮格。
  - 新增 `GET /api/videos/{id}/export-annotated` 匯出含框線與 ROI 疊加的 `.mp4` 影片，並支援 URL 深層連結（`?tab=results&run=...&video=...&t=...`）。
- **工作線 A6 + A7：跳幀速度 vs 召回基準、環境重現腳本、OpenAPI 合約腳本、架構決策書與 GitHub Actions CI**（`docs/DECISIONS.md`、`docs/WBS_AND_REPORT.md`、`.github/workflows/ci.yml`）。

### Fixed
- **工作線 A1：修正五項已證實核心系統缺陷**：
  1. 資安加固：限制 CORS 本地來源、`serve_spa` 路徑穿越檢查、自訂 `.py` 規則 AST 靜態危險指令防護與上傳路徑檢查。
  2. 暫停調參狀態保存：推論快照改存 `rule_states_before`，暫停後調整規則參數重算不再遺失累積停留/連續幀狀態。
  3. 併發追蹤隔離：`YoloInferenceEngine` 以 `(model_path, session_key)` 隔離各執行任務 Predictor 與 ByteTrack 狀態。
  4. 歷史一致性：每次啟動 Run 自動寫入不可變 `config_snapshot_json`，修改專案設定後不影響歷史 Run 回放。
  5. 卡住狀態恢復與串流時間校正：伺服器啟動自動將異常殘留 `running`/`paused` 標記為 `interrupted`；WS 連線遇已完成短片自動發送結果狀態；即時串流改用獨立讀幀執行緒、`perf_counter()` 真實計時與 `RingBuffer` 警報前/後錄影存檔。

---

## [v0.5.0] - 2026-12-16
### Changed
- **全面視覺升級為「Daylight Studio Pro」極簡現代工作台風格**：
  - **玻璃擬態頂部導覽與分段膠囊選單**：取代舊式藍色方塊與擁擠邊框，以精簡矢量辨識圖示、置中分段膠囊分頁（`影像工作台`、`場景與規則`、`即時監控室`、`結果檢閱台`）與右上極簡硬體狀態點呈現。
  - **明亮工作室層次與黑曜石影像舞台（`#0B0F17`）**：採用柔光淺灰底色 (`#F4F6FA`)、`studio-panel` 柔和懸浮卡片、`Plus Jakarta Sans + Noto Sans TC + JetBrains Mono` 等寬數字字體，搭配深邃影像畫布聚焦畫面辨識與時間軸。
  - **精緻微互動與狀態語言**：以小圓點微光標籤取代刺眼大色塊按鈕，精簡按鈕層級（單一核心 CTA），降低初學者操作心理負擔。

---

## [v0.4.8] - 2026-12-16
### Fixed
- **修復非 H.264 編碼影片（如 OpenCV `mp4v`、`.avi`、`.mkv`）在瀏覽器顯示「無法解碼此影片串流」的問題**：
  - 後端新增 `/api/videos/{video_id}/frame/{frame_idx}` 高效逐幀解碼串流端點（LRU `VideoCapture` 快取）。
  - 前端檢閱播放器在瀏覽器原生 `<video>` 無法解碼時，自動無縫切換至「相容串流畫布模式」，完整支援播放／暫停、拖曳時間軸、上/下一事件跳轉、`Highlight` 精華模式與即時 `CanvasOverlay` 框線疊加。

---

## [v0.4.7] - 2026-12-16
### Improved
- **「一鍵建立範例專案」真實人物影像化（必觸發實戰警報）**：改為利用內建人物樣本合成走入 `zone_a` 警戒區的示範影片（搭配預設 `480px`、`跳幀 2x`、`dwell_seconds=0.8s`），首次試用即可於數秒內看見真實 `person` 追蹤框與紅塊事件警報，並與無異常對照影片清楚區分。
- **新手引導精靈加入運算速度預設 & 專家工作台進階參數收合**：精靈 Step 2 新增「極速篩片 / 快速均衡 / 標準精度」一鍵切換；專家工作台將信心門檻、追蹤器、解析度與跳幀加速整合為可摺疊「進階辨識與提速參數」並附白話說明。
- **背景預熱裝置偵測與分段回放 API**：伺服器啟動時背景預熱 `get_compute_device_info()` 消除首次健康檢查延遲；`/api/videos/{id}/playback` 支援 `offset` 與 `limit` 分頁切片以因應長影片查詢。

---

## [v0.4.6] - 2026-12-16
### Fixed
- **修復「只看觸發片段 (Highlight)」在無異常影片 (`PASS`) 持續播放的問題**：開啟「只看觸發片段」後，若目前或切換到的影片沒有任何異常觸發區間（`events.length === 0`），系統會自動跳過無異常影片並定位至下一支異常影片的第一個觸發事件前 1.5 秒自動接續播放；若整批皆無異常事件則自動停止並顯示明確提示。
- **修復切換過濾條件時 `initialVideoId` 覆寫使用者當前選片**：使用 `consumedInitialRef` 記錄已套用過的初始指定影片，避免後續切換「只看異常影片」或重算時把畫面拉回舊影片。

---

## [v0.4.5] - 2026-12-16
### Changed
- **合併「批次結果牆」與「連續檢閱器」為「結果牆與連續檢閱」（`BatchReviewCenter`）**：支援同一頁切換「檢閱播放（左縮圖清單＋右播放器）」與「總覽封面牆」，點擊任一影片直接載入播放與事件時間軸，無須分頁來回切換。

### Fixed
- **修復點擊影片時的 `insertBefore` DOM 渲染異常**：將播放器與 `CanvasOverlay` 整體以 `currentVideoId` 為 key 隔離重建，將動態圖示旁的文字節點改為 `<span>` 包裝並加上 `translate="no"` 防護。
- **修復「下一事件 (N)」無法往後跳轉的 Bug**：原先跳轉至 `start_sec - 1.0s` 後，`events.find(start_sec > currentTime + 0.15)` 會再次命中同一個事件導致原地打轉；現改以事件索引追蹤與區間判定，確保 `P / N` 可順暢循環切換每個異常事件並顯示 `事件 i/N` 計數。

---

## [v0.4.4] - 2026-12-16
### Fixed
- **修正即時除錯室「暫停 / 繼續 / 單幀步進」狀態搶寫問題**：`RunSession._process_capture` 在送出推論結果前重新讀取最新暫停旗標，避免 CPU 慢速推論剛完成的那一幀把 UI 狀態洗回「運行中」，並在任務完成或停止後明確鎖定控制按鈕與導引前往檢閱。

### Added
- **硬體推論裝置偵測（`/api/health` + 頂部狀態標籤）**：自動偵測目前是否啟用 CUDA GPU 或處於 CPU 模式，並於 CPU 環境主動提示優化建議。
- **推論速度最佳化參數（`imgsz` 與 `frame_stride` 跳幀加速）**：支援在專案設定選擇 `320 / 480 / 640` 推論解析度與 `1x ~ 5x` 跳幀倍率，大幅降低本機 CPU 推論延遲同時保留完整時間軸快取。
- **「ROI 與規則運作流程」30 秒白話圖解與檢閱直連**：於專案頁加入收合式原理圖解，並於即時除錯室完成橫幅及事件日誌加入「前往連續檢閱器確認事件」直達按鈕。

---

## [v0.4.3] - 2026-12-16
### Improved
- **智慧規則參數控制項**：`roi_name` / `line_name` 參數下方自動列出已繪製的畫布區域標籤可一鍵綁定；`direction`（雙向 / 單向）與 `anchor`（中心點 / 腳底點）改為直覺下拉選單，免除手動輸入字串錯誤。
- **ROI 編輯器與專案卡片細節強化**：`RoiEditorPanel` 支援一鍵清空全部區域；專案清單卡片直接顯示使用的 `.pt` 權重名稱。

---

## [v0.4.2] - 2026-12-16
### Added
- **一鍵建立入門範例專案（`/api/projects/utils/create-demo`）**：自動生成多段範例測試影片與預設 `zone_a` 警戒區專案，新手免準備影片即可在 5 秒內完整體驗預檢、即時辨識與批次檢閱。
- **線上自訂 Python 規則編輯器（`RuleEditorModal` + `/api/rules/file`）**：技術人員可直接在網頁瀏覽、建立、修改 `rules/*.py` 規則並即時做語法檢查與熱重載。
- **專案近期執行紀錄看板與可點擊模型類別**：於專家工作台顯示專案近期執行任務並一鍵跳轉「批次結果牆」；點擊模型類別標籤可直接填入啟用規則的目標類別，並附白話文參數說明提示。

---

## [v0.4.1] - 2026-12-15
### Added
- **雙模式專案設定介面（新手引導精靈 + 專家工作台）**：
  - **新手引導精靈（Wizard）**：3 步驟白話引導流程（1. 選擇場景範本 → 2. 拖曳上傳影片／選擇建議模型 → 3. 畫布標記區域與一鍵開跑）。
  - **專家工作台（Pro Workbench）**：高密度三欄式開發者工作台，一鍵切換不互斥。
- **五大實戰場景範本庫（`projectTemplates.ts`）**：內建警戒區侵入、越線計數、目標防抖、工地安全帽檢查、純視覺探索，點擊即自動配好模型與判斷邏輯。
- **專案內直接畫布標記 ROI 與越線（`RoiEditorPanel`）**：無須等到辨識開始，直接於來源首幀畫面滑鼠拉框定義多邊形 ROI 或虛擬越線。

---

## [v0.4.0] - 2026-12-15
### Added
- **本機檔案與資料夾視覺化瀏覽器（`PathPickerModal` + `/api/projects/utils/browse`）**：免手動複製貼上 Windows 路徑，支援快速切換工作區／桌面／磁碟機瀏覽 `.pt` 模型、單一影片與影片資料夾。
- **拖曳上傳影片來源（`/api/projects/utils/upload-source`）**：於專案來源設定區直接拖放多部影片即可自動建置批次來源。
- **YOLO 模型類別檢查器（`/api/projects/utils/inspect-model`）**：自動探索本機 `.pt` 權重與官方預訓練模型，並列出模型輸出的全部類別名稱與 ID。
- **4 項開跑前環境預檢（`/api/projects/utils/preflight`）**：啟動前一次驗證模型權重、影片/串流解碼與首幀預覽、ROI 名稱與目標類別相容性、自訂規則狀態。
- **專案搜尋與一鍵複製（`/api/projects/{id}/duplicate`）**：快速管理多組測試專案設定。

---

## [v0.3.0] - 2026-12-14
### Added
- **影片上傳即時預覽**：上傳影片後立即於左側卡片與中央主畫面顯示完整預覽播放器與解析度／時長資訊。
- **影片辨識進度時間軸與 ETA 預估**：辨識過程中即時顯示進度條百分比、已耗時、預估剩餘時間（ETA）與即時 FPS。
- **完整影片結果回放與 MP4 下載**：辨識完成後不再只停留在最後一幀，改為提供可播放、拖曳時間軸、逐幀檢查且支援「辨識結果 / 前處理 / 三圖對比」與「物件點擊定位」的完整影片回放器，並可直接下載完整辨識後的 `.mp4` 影片檔。
- **全畫面 ErrorBoundary 防護**：避免單一元件渲染異常導致整個頁面空白。

### Fixed
- **修正影片辨識按下「暫停」時網頁變白當掉的問題**：防止 `videoState` 切換為 `paused` 時誤觸發 `update_config` 造成額外同步推論阻塞，並將重播推論改為背景執行緒安全處理。

---

## [v0.2.2] - 2026-12-14
### Added
- **物件明細點擊定位與聚光燈高亮（Spotlight Highlight）**：點擊右側「物件明細」任一物件時，自動捲動定位至該物件位置，將周圍畫面柔暗處理並以亮金色／紅色角標框選標示目標；若為 `seg` 分割模型，同步沿精確分割多邊形輪廓（`mask_polygon`）高亮發光。
- **物件特寫放大與快速搜尋**：新增「特寫放大（1.85× 聚焦目標中心）」切換按鈕、物件明細即時搜尋框，以及可點擊的類別統計標籤（一鍵篩選特例類別）。

---

## [v0.2.1] - 2026-12-14
### Improved
- **多圖一鍵批次預覽前處理**：點擊「預覽前處理」現在會一次套用至佇列中的所有圖片，並自動切換「多圖總覽」圖層至「前處理」，免除逐張點擊。
- **多圖總覽物件彙總面板**：在「多圖總覽」頂部新增跨圖片出現物件總計（含每個類別總數與出現張數），支援點擊類別標籤篩選對應圖片，並可一鍵切換總覽圖層（辨識結果 / 前處理 / 原圖）。
- **請求逾時與按鈕狀態防護**：為圖片前處理與辨識請求加入明確逾時防護（`fetchWithTimeout`）與「停止預覽 / 停止辨識」中斷機制，確保按鈕與狀態列於完成、失敗或取消後立即切換恢復。

---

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
