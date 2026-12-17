# 可重現量化評估與效能基準 (`eval/`)

本目錄保存 **YoloDashboard** 的可重現 Ground Truth 標註、切分實驗結果與真實跳幀推論基準數據。

## 檔案說明

| 檔案 | 用途 | 說明 |
| :--- | :--- | :--- |
| `gt_newtaipei_28.json` | 28 支新北監視器實測片段標註 | 依拍攝時序切分為 `tune`（#1–#18，18 支）與 `test`（#19–#28，10 支），含 ROI `zone_a` 與越線 `zone_B` 座標。 |
| `run_reproducible_eval.py` | 18 / 10 切分重算與評估腳本 | 於 `tune` 組執行 25 組網格掃描並凍結最佳參數，單次評估於 `test` 保留組；同步稽核 `builtin.littering` 於 COCO 類別之表現。 |
| `eval_results.json` / `eval_summary.csv` | 實測評估輸出紀錄 | 完整 Precision、Recall、F1、TP/FP/FN 與每支測試片段明細。 |
| `benchmark_real_strides.py` | 實機多倍率 YOLO 效能腳本 | 實際以 `yolo11n.pt` 與 `yolo11m.pt` (`imgsz=480`) 分別跑過 `1x / 2x / 3x / 5x`，量測純推論耗時與端到端含解碼耗時。 |
| `stride_benchmark.csv` / `stride_benchmark.json` | 實測多倍率基準數據 | 標記為 `mode=measured` 的真實推論數據，無人工倍數外推。 |

## 資料授權與隱私規範

- **來源與授權**：28 支實測片段為合作單位提供之新北路段街角監視研究資料（`D:\MiTAC\...` 本機目錄），僅供研發驗證與模型/規則效能評估，**原始影音與人物臉部畫面不納入 Git 版控**。
- **簡報與展示遮蔽**：於公開報告或簡報引用實拍畫面時，須依個資規範進行行人臉部與車輛牌照模糊遮蔽。

## 本機重現步驟

```powershell
# 1. 重現 28 支片段 18/10 切分量化評估（讀取快取約 < 5 秒）
.\backend\.venv\Scripts\python.exe .\eval\run_reproducible_eval.py

# 2. 實機重跑 1x / 2x / 3x / 5x 真實 YOLO 跳幀基準（需連同本地影片目錄）
.\backend\.venv\Scripts\python.exe .\eval\benchmark_real_strides.py
```
