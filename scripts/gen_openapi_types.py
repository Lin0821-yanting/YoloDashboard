"""Export OpenAPI contract and validate frontend/backend endpoint parity (WBS-B5).

Usage:
  python scripts/gen_openapi_types.py          # Update docs/openapi_contract.json & verify frontend paths
  python scripts/gen_openapi_types.py --check  # Fail non-zero if openapi_contract.json or frontend routes drift
"""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
CONTRACT_PATH = ROOT_DIR / "docs" / "openapi_contract.json"
FRONTEND_CLIENT_PATH = ROOT_DIR / "frontend" / "src" / "api" / "client.ts"

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402


def _normalize_frontend_path(raw: str) -> str:
    # Strip query string and replace ${...} template params with {*} wildcard
    no_qs = raw.split("?", 1)[0]
    return re.sub(r"\$\{[^}]+\}", "{param}", no_qs)


def _match_openapi_path(front_pattern: str, openapi_paths: set[str]) -> bool:
    if front_pattern in openapi_paths:
        return True
    front_parts = front_pattern.strip("/").split("/")
    for op in openapi_paths:
        op_parts = op.strip("/").split("/")
        if len(front_parts) != len(op_parts):
            continue
        if all(
            fp == opp or (fp == "{param}" and opp.startswith("{") and opp.endswith("}"))
            for fp, opp in zip(front_parts, op_parts)
        ):
            return True
    return False


def check_frontend_route_parity(openapi_paths: set[str]) -> list[str]:
    text = FRONTEND_CLIENT_PATH.read_text(encoding="utf-8")
    raw_urls = re.findall(r'["`\'](/api/[^"`\'\s]+)["`\']', text)
    missing: list[str] = []
    for raw in sorted(set(raw_urls)):
        norm = _normalize_frontend_path(raw)
        if not _match_openapi_path(norm, openapi_paths):
            missing.append(norm)
    return missing


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Verify contract & route parity without modifying files")
    args = parser.parse_args()

    schema = app.openapi()
    openapi_paths = set(schema.get("paths", {}).keys())
    missing = check_frontend_route_parity(openapi_paths)
    if missing:
        print(f"ERROR: Frontend client references unknown API paths: {missing}", file=sys.stderr)
        return 1

    rendered = json.dumps(schema, indent=2, ensure_ascii=False)
    if args.check:
        if not CONTRACT_PATH.exists():
            print(f"ERROR: Missing contract file: {CONTRACT_PATH}", file=sys.stderr)
            return 1
        current = CONTRACT_PATH.read_text(encoding="utf-8")
        if json.loads(current) != json.loads(rendered):
            print("ERROR: docs/openapi_contract.json is out of date. Run: python scripts/gen_openapi_types.py", file=sys.stderr)
            return 1
        print(
            f"OK: OpenAPI contract in sync ({len(openapi_paths)} paths, "
            f"{len(schema.get('components', {}).get('schemas', {}))} schemas) & frontend routes verified."
        )
        return 0

    CONTRACT_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONTRACT_PATH.write_text(rendered, encoding="utf-8")
    print(
        f"Exported OpenAPI contract ({len(openapi_paths)} paths, "
        f"{len(schema.get('components', {}).get('schemas', {}))} schemas) -> {CONTRACT_PATH} "
        "(frontend API parity verified)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
