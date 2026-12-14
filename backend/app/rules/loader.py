import importlib.util
import inspect
import sys
import traceback
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Type

from app.config import RULES_DIR
from app.rules.base import BaseRule
from app.rules.builtin import BUILTIN_RULE_CLASSES


class RuleRegistry:
    """Discovers, registers, and hot-reloads built-in and custom Python rules."""

    def __init__(self, rules_dir: Path = RULES_DIR) -> None:
        self.rules_dir = rules_dir
        self._classes: Dict[str, Type[BaseRule]] = {}
        self._meta: Dict[str, Dict[str, Any]] = {}
        self._load_errors: List[Dict[str, str]] = []
        self._reload_seq = 0
        self.reload()

    def reload(self) -> Dict[str, Any]:
        importlib.invalidate_caches()
        self._reload_seq += 1
        self._classes.clear()
        self._meta.clear()
        self._load_errors.clear()

        for cls in BUILTIN_RULE_CLASSES:
            rid = getattr(cls, "rule_id", None) or f"builtin.{cls.__name__}"
            cls.rule_id = rid
            self._classes[rid] = cls
            self._meta[rid] = self._extract_meta(cls, rid, source="builtin", file_path=None)

        if self.rules_dir.exists():
            for py_file in sorted(self.rules_dir.glob("*.py")):
                if py_file.name.startswith("_"):
                    continue
                self._load_file(py_file)

        return {
            "count": len(self._classes),
            "errors": list(self._load_errors),
        }

    def _load_file(self, py_file: Path) -> None:
        mod_name = f"yolo_custom_rule_{py_file.stem}_{self._reload_seq}"
        try:
            source = py_file.read_text(encoding="utf-8")
            spec = importlib.util.spec_from_loader(mod_name, loader=None)
            if spec is None:
                raise ImportError(f"Cannot create module spec for {py_file}")
            module = importlib.util.module_from_spec(spec)
            module.__file__ = str(py_file)
            sys.modules[mod_name] = module
            exec(compile(source, str(py_file), "exec"), module.__dict__)

            for _, obj in inspect.getmembers(module, inspect.isclass):
                if issubclass(obj, BaseRule) and obj is not BaseRule and obj.__module__ == mod_name:
                    rid = getattr(obj, "rule_id", "") or f"custom.{py_file.stem}.{obj.__name__}"
                    obj.rule_id = rid
                    self._classes[rid] = obj
                    self._meta[rid] = self._extract_meta(
                        obj, rid, source="custom", file_path=str(py_file)
                    )
        except Exception as exc:
            self._load_errors.append(
                {
                    "file": py_file.name,
                    "error": f"{type(exc).__name__}: {exc}",
                    "traceback": traceback.format_exc(),
                }
            )

    @staticmethod
    def _extract_meta(
        cls: Type[BaseRule], rule_id: str, source: str, file_path: Optional[str]
    ) -> Dict[str, Any]:
        params = dict(getattr(cls, "params", {}) or {})
        param_schema = []
        for k, v in params.items():
            ptype = "bool" if isinstance(v, bool) else ("int" if isinstance(v, int) else ("float" if isinstance(v, float) else "str"))
            param_schema.append({"key": k, "type": ptype, "default": v})
        return {
            "rule_id": rule_id,
            "name": getattr(cls, "name", cls.__name__),
            "description": getattr(cls, "description", "") or (inspect.getdoc(cls) or ""),
            "source": source,
            "file_path": file_path,
            "params": params,
            "param_schema": param_schema,
        }

    def list_rules(self) -> List[Dict[str, Any]]:
        return list(self._meta.values())

    def get_errors(self) -> List[Dict[str, str]]:
        return list(self._load_errors)

    def build_rule_instances(
        self, rule_configs: List[Dict[str, Any]]
    ) -> List[Tuple[str, BaseRule]]:
        """Instantiate enabled rules from project config list."""
        instances: List[Tuple[str, BaseRule]] = []
        for cfg in rule_configs:
            if not cfg.get("enabled", True):
                continue
            rid = cfg.get("rule_id", "")
            cls = self._classes.get(rid)
            if cls is None:
                continue
            params = cfg.get("params") or {}
            instances.append((rid, cls(params=params)))
        return instances


rule_registry = RuleRegistry()
