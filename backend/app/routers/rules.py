from fastapi import APIRouter

from app.config import RULES_DIR
from app.engine.runner import run_manager
from app.rules.loader import rule_registry

router = APIRouter(prefix="/api/rules", tags=["rules"])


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
    # Propagate hot-reload into any active run sessions
    for sess in list(run_manager._sessions.values()):
        sess.reload_rules()
    return {
        "reloaded": True,
        "count": res["count"],
        "errors": res["errors"],
        "rules": rule_registry.list_rules(),
    }
