"""Seed dan migrasi data lokal CargoLens (containers, scenarios, plans) ke Supabase."""

from __future__ import annotations

import json
import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.data.containers import CONTAINERS
from backend.storage import (
    _load_plans_local,
    _plan_record_to_row,
    get_supabase_client,
    is_supabase_configured,
)

SCENARIOS_PATH = _REPO_ROOT / "backend" / "data" / "scenarios.json"
PLANS_PATH = _REPO_ROOT / "backend" / "data" / "plans.json"


def migrate() -> int:
    if not is_supabase_configured():
        print("ERROR: SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.")
        return 1

    client = get_supabase_client()
    assert client is not None

    # 1. Seed container_specs
    container_rows = [
        {
            "code": spec["type"],
            "name": spec["name"],
            "length_cm": spec["length_cm"],
            "width_cm": spec["width_cm"],
            "height_cm": spec["height_cm"],
            "max_payload_kg": spec["max_payload_kg"],
            "volume_m3": spec["volume_m3"],
        }
        for spec in CONTAINERS.values()
    ]
    client.table("container_specs").upsert(container_rows).execute()
    print(f"Upserted container_specs: {len(container_rows)} rows")

    # 2. Seed cargo_scenarios
    raw_scenarios = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8")).get("scenarios", [])
    scenario_rows = [
        {
            "scenario_id": s["id"],
            "title": s["name"],
            "description": s.get("description", ""),
            "container_type": s["container_type"],
            "items": s.get("items", []),
            "expected_notes": (
                f"expected_outcome={s.get('expected_outcome', 'awaiting_human_approval')}"
                + (
                    f"; rules={json.dumps(s['rules'])}"
                    if s.get("rules")
                    else ""
                )
            ),
        }
        for s in raw_scenarios
    ]
    client.table("cargo_scenarios").upsert(scenario_rows).execute()
    print(f"Upserted cargo_scenarios: {len(scenario_rows)} rows")

    # 3. Migrate existing local cargo_plans (parents first so FK parent_plan_id succeeds)
    local_plans = _load_plans_local(PLANS_PATH)
    local_plans.sort(key=lambda p: (1 if p.get("parent_plan_id") else 0, p.get("created_at") or ""))
    if local_plans:
        plan_rows = [_plan_record_to_row(p) for p in local_plans]
        for row in plan_rows:
            client.table("cargo_plans").upsert(row).execute()
        print(f"Upserted cargo_plans: {len(plan_rows)} rows")
    else:
        print("Upserted cargo_plans: 0 rows (plans.json kosong)")

    # 4. Verify row counts from Supabase
    print("--- VERIFICATION ---")
    for table in ("container_specs", "cargo_scenarios", "cargo_plans", "chat_sessions"):
        resp = client.table(table).select("*", count="exact").execute()
        print(f"  {table}: {resp.count} rows")
    return 0


if __name__ == "__main__":
    raise SystemExit(migrate())
