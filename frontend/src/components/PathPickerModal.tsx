import React, { useEffect, useState } from "react";
import { ArrowUp, Check, FileVideo, Folder, HardDrive, Package, X } from "lucide-react";
import { api } from "../api/client";
import { BrowseResponse } from "../types";

interface PathPickerModalProps {
  open: boolean;
  title: string;
  mode: "dir" | "video" | "model";
  initialPath?: string;
  onSelect: (selectedPath: string) => void;
  onClose: () => void;
}

export const PathPickerModal: React.FC<PathPickerModalProps> = ({
  open,
  title,
  mode,
  initialPath = "",
  onSelect,
  onClose,
}) => {
  const [data, setData] = useState<BrowseResponse | null>(null);
  const [pathInput, setPathInput] = useState(initialPath);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const navigate = async (target: string) => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.browsePath(target, mode);
      setData(res);
      setPathInput(res.current_path);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      navigate(initialPath);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs">
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900">{title}</h3>
            <p className="text-[11px] text-slate-500">
              {mode === "dir"
                ? "請瀏覽並選擇包含影片檔的資料夾"
                : mode === "model"
                ? "請選擇 YOLO 模型權重檔 (.pt)"
                : "請選擇單一影片檔"}
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Shortcuts */}
        {data && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-4 py-2">
            {data.shortcuts.map((sc) => (
              <button
                key={sc.path}
                onClick={() => navigate(sc.path)}
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
              >
                <HardDrive className="h-3 w-3 text-slate-400" />
                {sc.label}
              </button>
            ))}
          </div>
        )}

        {/* Path Bar */}
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2 text-xs">
          <button
            disabled={!data?.parent_path || loading}
            onClick={() => data?.parent_path && navigate(data.parent_path)}
            className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" /> 上一層
          </button>
          <input
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") navigate(pathInput);
            }}
            className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          />
          <button
            onClick={() => navigate(pathInput)}
            className="rounded-lg bg-slate-800 px-3 py-1.5 font-medium text-white hover:bg-slate-700"
          >
            前往
          </button>
        </div>

        {err && <div className="bg-rose-50 px-4 py-2 text-xs text-rose-700">{err}</div>}

        {/* Directory & File List */}
        <div className="flex-1 space-y-1 overflow-y-auto p-3 text-xs">
          {loading && <div className="py-8 text-center text-slate-400">讀取目錄中...</div>}

          {!loading &&
            data?.dirs.map((d) => (
              <div
                key={d.path}
                onDoubleClick={() => navigate(d.path)}
                onClick={() => navigate(d.path)}
                className="flex cursor-pointer items-center justify-between rounded-lg border border-transparent px-3 py-2 hover:border-slate-200 hover:bg-slate-50"
              >
                <div className="flex items-center gap-2 font-medium text-slate-800">
                  <Folder className="h-4 w-4 text-amber-500" />
                  <span>{d.name}</span>
                </div>
                <span className="text-[11px] text-slate-400">開啟 →</span>
              </div>
            ))}

          {!loading &&
            data?.files.map((f) => (
              <div
                key={f.path}
                onClick={() => {
                  if (mode !== "dir") {
                    onSelect(f.path);
                    onClose();
                  }
                }}
                className={`flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 ${
                  mode === "dir"
                    ? "bg-slate-50/70 text-slate-500"
                    : "cursor-pointer bg-white hover:border-blue-400 hover:bg-blue-50/50"
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-slate-800">
                  {f.kind === "model" ? (
                    <Package className="h-4 w-4 text-indigo-500" />
                  ) : (
                    <FileVideo className="h-4 w-4 text-blue-500" />
                  )}
                  <span>{f.name}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">{f.size_mb} MB</span>
              </div>
            ))}

          {!loading && data && data.dirs.length === 0 && data.files.length === 0 && (
            <div className="py-8 text-center text-slate-400">此目錄下無符合條件的項目</div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-3 text-xs">
          <span className="text-slate-500">
            {data
              ? `目前位置：${data.current_path}` +
                (mode === "dir" ? `（含 ${data.video_count_here} 部影片）` : "")
              : ""}
          </span>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
            >
              取消
            </button>
            {mode === "dir" && data && (
              <button
                onClick={() => {
                  onSelect(data.current_path);
                  onClose();
                }}
                className="flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-700"
              >
                <Check className="h-3.5 w-3.5" /> 選擇此資料夾
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
