"""Generate a concise OpenAPI endpoint & schema summary for frontend-backend contract verification (WBS-B5)."""
import json
from pathlib import Path
import sys

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402


def main() -> None:
    schema = app.openapi()
    out_path = Path(__file__).resolve().parent.parent / "docs" / "openapi_contract.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(schema, indent=2, ensure_ascii=False), encoding="utf-8")
    paths = sorted(schema.get("paths", {}).keys())
    print(f"Exported OpenAPI contract ({len(paths)} paths, {len(schema.get('components', {}).get('schemas', {}))} schemas) -> {out_path}")


if __name__ == "__main__":
    main()
