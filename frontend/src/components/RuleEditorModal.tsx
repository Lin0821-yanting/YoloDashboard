import React, { useEffect, useState } from "react";
import { Code2, Plus, RefreshCw, Save, X } from "lucide-react";
import { api } from "../api/client";

interface RuleEditorModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

export const RuleEditorModal: React.FC<RuleEditorModalProps> = ({ open, onClose, onSaved }) => {
  const [files, setFiles] = useState<{ name: string; size_bytes: number }[]>([]);
  const [activeFilename, setActiveFilename] = useState("");
  const [newFilename, setNewFilename] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const loadFiles = async (selectName?: string) => {
    const res = await api.listRuleFiles();
    setFiles(res.files);
    const target = selectName || res.files[0]?.name || "custom_rule.py";
    if (target) {
      await openFile(target);
    }
  };

  const openFile = async (filename: string) => {
    setErrorMsg("");
    setStatusMsg("");
    const res = await api.readRuleFile(filename);
    setActiveFilename(res.filename);
    setContent(res.content);
  };

  useEffect(() => {
    if (open) {
      loadFiles().catch((e) => setErrorMsg(String(e)));
    }
  }, [open]);

  const handleSave = async () => {
    if (!activeFilename.trim()) return;
    setSaving(true);
    setErrorMsg("");
    setStatusMsg("");
    try {
      const res = await api.saveRuleFile(activeFilename, content);
      if (res.errors.length > 0) {
        setErrorMsg(res.errors.map((e) => `${e.file}: ${e.error}`).join("；"));
      } else {
        setStatusMsg(`已儲存 ${res.filename} 並熱重載（共 ${res.count} 條規則）`);
      }
      await loadFiles(res.filename);
      await onSaved();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs">
      <div className="flex h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-violet-600" />
            <h3 className="text-sm font-bold text-slate-900">線上 Python 判斷規則編輯器</h3>
            <span className="rounded bg-violet-50 px-2 py-0.5 text-[11px] font-medium text-violet-700">
              儲存即自動語法檢查並熱重載
            </span>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-12 overflow-hidden">
          {/* File list */}
          <div className="col-span-3 flex flex-col border-r border-slate-100 bg-slate-50 p-3">
            <div className="mb-2 flex gap-1">
              <input
                value={newFilename}
                onChange={(e) => setNewFilename(e.target.value)}
                placeholder="新檔名如 alert.py"
                className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
              />
              <button
                onClick={() => {
                  const fname = newFilename.trim() || `rule_${files.length + 1}.py`;
                  setNewFilename("");
                  openFile(fname);
                }}
                className="rounded-md bg-violet-600 px-2 py-1 text-xs font-medium text-white hover:bg-violet-700"
                title="從範本新增規則"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto text-xs">
              {files.map((f) => (
                <button
                  key={f.name}
                  onClick={() => openFile(f.name)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-mono transition ${
                    activeFilename === f.name
                      ? "bg-violet-100 font-semibold text-violet-800"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <span className="truncate">{f.name}</span>
                  <span className="text-[10px] text-slate-400">{f.size_bytes}B</span>
                </button>
              ))}
            </div>
          </div>

          {/* Code editor */}
          <div className="col-span-9 flex flex-col overflow-hidden p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-slate-700">
                rules/{activeFilename}
              </span>
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {saving ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                {saving ? "儲存重載中..." : "儲存並熱重載"}
              </button>
            </div>

            {statusMsg && (
              <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-700">
                ✓ {statusMsg}
              </div>
            )}
            {errorMsg && (
              <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs text-rose-700">
                {errorMsg}
              </div>
            )}

            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              spellCheck={false}
              className="flex-1 resize-none rounded-xl border border-slate-200 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-slate-100 focus:border-violet-500 focus:outline-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
