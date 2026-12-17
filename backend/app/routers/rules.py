import ast
from pathlib import Path
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.config import RULES_DIR, ensure_directories
from app.engine.runner import run_manager
from app.rules.loader import rule_registry

router = APIRouter(prefix="/api/rules", tags=["rules"])

NEW_RULE_TEMPLATE = """from app.rules.base import BaseRule, FrameContext, OverlayBox, RuleResult


class MyCustomRule(BaseRule):
    \"\"\"自訂判斷邏輯範例\"\"\"

    rule_id = "custom.{stem}"
    name = "我的自訂規則 ({stem})"
    description = "當畫面或 ROI 區域內出現指定目標時觸發提醒。"
    params = {{
        "target_classes": "person",
        "min_conf": 0.4,
        "min_count": 1,
    }}

    def on_frame(self, ctx: FrameContext) -> RuleResult:
        targets = ctx.filter(
            cls=str(self.params.get("target_classes", "person")),
            min_conf=float(self.params.get("min_conf", 0.4)),
        )
        triggered = len(targets) >= int(self.params.get("min_count", 1))
        overlays = [
            OverlayBox(
                bbox=d.bbox,
                color="#ef4444" if triggered else "#38bdf8",
                label=f"{{d.cls_name}} {{d.conf:.2f}}",
            )
            for d in targets
        ]
        return RuleResult(
            triggered=triggered,
            level="alert" if triggered else "ok",
            message=f"偵測到 {{len(targets)}} 個目標" if triggered else "正常",
            metrics={{"count": len(targets)}},
            overlays=overlays,
        )
"""


class SaveRuleFileRequest(BaseModel):
    filename: str
    content: str


# 基本靜態語法與黑名單防呆（非 OS 級行程沙箱；跨站存取另由嚴格 CORS 邊界擋下）
_FORBIDDEN_IMPORTS = {
    "os",
    "sys",
    "subprocess",
    "shutil",
    "socket",
    "ctypes",
    "urllib",
    "requests",
    "http",
    "pathlib",
    "importlib",
    "builtins",
    "pickle",
    "marshal",
    "pty",
    "fcntl",
    "winreg",
    "webbrowser",
    "tempfile",
    "glob",
}
_FORBIDDEN_CALLS = {
    "eval",
    "exec",
    "compile",
    "__import__",
    "open",
    "getattr",
    "setattr",
    "delattr",
    "globals",
    "locals",
    "vars",
    "system",
    "popen",
    "rmtree",
    "remove",
    "unlink",
    "rmdir",
}
_FORBIDDEN_ATTRS = {
    "__subclasses__",
    "__globals__",
    "__builtins__",
    "__import__",
    "__code__",
    "__closure__",
    "__dict__",
    "__mro__",
    "__bases__",
}


def _safe_rule_path(filename: str) -> Path:
    ensure_directories()
    raw = filename.strip()
    if not raw or ".." in raw or "/" in raw or "\\" in raw:
        raise HTTPException(status_code=400, detail="無效的規則檔名（不可包含路徑分隔或 ..）")
    clean = Path(raw).name
    if not clean.endswith(".py"):
        clean += ".py"
    if not clean or clean.startswith("_"):
        raise HTTPException(status_code=400, detail="無效的規則檔名（需為 .py 且不可為底線開頭）")
    resolved = (RULES_DIR / clean).resolve()
    if not resolved.is_relative_to(RULES_DIR.resolve()):
        raise HTTPException(status_code=400, detail="規則路徑超出允許範圍")
    return resolved


def _validate_rule_ast(content: str, filename: str) -> None:
    try:
        tree = ast.parse(content, filename=filename)
    except SyntaxError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Python 語法錯誤 (第 {exc.lineno} 行): {exc.msg}",
        )
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = alias.name.split(".")[0]
                if root in _FORBIDDEN_IMPORTS:
                    raise HTTPException(status_code=400, detail=f"安全檢查拒絕：規則不可匯入 {root}")
        elif isinstance(node, ast.ImportFrom):
            root = (node.module or "").split(".")[0]
            if root in _FORBIDDEN_IMPORTS:
                raise HTTPException(status_code=400, detail=f"安全檢查拒絕：規則不可匯入 {root}")
        elif isinstance(node, ast.Attribute):
            if node.attr in _FORBIDDEN_ATTRS:
                raise HTTPException(status_code=400, detail=f"安全檢查拒絕：規則不可存取受限屬性 {node.attr}")
        elif isinstance(node, ast.Call):
            fn = node.func
            name = fn.id if isinstance(fn, ast.Name) else (fn.attr if isinstance(fn, ast.Attribute) else "")
            if name in _FORBIDDEN_CALLS:
                raise HTTPException(status_code=400, detail=f"安全檢查拒絕：規則不可呼叫危險函式 {name}()")


@router.get("")
def api_list_rules():
    return {
        "rules": rule_registry.list_rules(),
        "errors": rule_registry.get_errors(),
        "rules_dir": str(RULES_DIR),
    }


@router.post("/reload")
def api_reload_rules():
    res = rule_registry.reload()
    for sess in list(run_manager._sessions.values()):
        sess.reload_rules()
    return {
        "reloaded": True,
        "count": res["count"],
        "errors": res["errors"],
        "rules": rule_registry.list_rules(),
    }


@router.get("/files")
def api_list_rule_files():
    ensure_directories()
    files = []
    for p in sorted(RULES_DIR.glob("*.py")):
        if p.name.startswith("_"):
            continue
        files.append({"name": p.name, "size_bytes": p.stat().st_size})
    return {"files": files, "rules_dir": str(RULES_DIR)}


@router.get("/file")
def api_read_rule_file(name: str):
    p = _safe_rule_path(name)
    if not p.exists():
        stem = p.stem
        return {"filename": p.name, "exists": False, "content": NEW_RULE_TEMPLATE.format(stem=stem)}
    return {"filename": p.name, "exists": True, "content": p.read_text(encoding="utf-8")}


@router.put("/file")
def api_save_rule_file(payload: SaveRuleFileRequest):
    p = _safe_rule_path(payload.filename)
    _validate_rule_ast(payload.content, str(p))
    p.write_text(payload.content, encoding="utf-8")
    res = rule_registry.reload()
    for sess in list(run_manager._sessions.values()):
        sess.reload_rules()
    return {
        "saved": True,
        "filename": p.name,
        "count": res["count"],
        "errors": res["errors"],
        "rules": rule_registry.list_rules(),
    }
