"""Penyimpanan CargoLens ke Supabase (dengan fallback JSON lokal atomik)."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

_REPO_ROOT = Path(__file__).resolve().parent.parent
_BACKEND_DIR = Path(__file__).resolve().parent
load_dotenv(_REPO_ROOT / ".env", override=False)
load_dotenv(_BACKEND_DIR / ".env", override=False)

_DEFAULT_PLANS_PATH = (
    Path(tempfile.gettempdir()) / "cargolens_plans.json"
    if os.getenv("VERCEL")
    else (_BACKEND_DIR / "data" / "plans.json")
)
_DEFAULT_SCENARIOS_PATH = _BACKEND_DIR / "data" / "scenarios.json"

_PLACEHOLDER_MARKERS: tuple[str, ...] = (
    "your-project-ref",
    "your_supabase_",
    "replace_me",
    "changeme",
)

_supabase_client: Any = None
_supabase_client_key: tuple[str, str] | None = None

_CONTAINER_SPECS_TTL_SECONDS = 300.0
_container_specs_cache: dict[str, dict[str, Any]] | None = None
_container_specs_cache_key: tuple[str, str] | None = None
_container_specs_cached_at: float = 0.0

_SCENARIOS_TTL_SECONDS = 120.0
_scenarios_cache: list[dict[str, Any]] | None = None
_scenarios_cache_key: tuple[str, str] | None = None
_scenarios_cached_at: float = 0.0

_plan_rules_cache: dict[str, dict[str, Any]] = {}
_cargo_plans_has_rules_col: bool | None = None


def clear_storage_caches() -> None:
    """Mengosongkan cache memori Supabase untuk container_specs, scenarios, dan plan rules."""
    global _container_specs_cache, _container_specs_cache_key, _container_specs_cached_at
    global _scenarios_cache, _scenarios_cache_key, _scenarios_cached_at
    global _cargo_plans_has_rules_col
    _container_specs_cache = None
    _container_specs_cache_key = None
    _container_specs_cached_at = 0.0
    _scenarios_cache = None
    _scenarios_cache_key = None
    _scenarios_cached_at = 0.0
    _plan_rules_cache.clear()
    _cargo_plans_has_rules_col = None


def _get_supabase_credentials() -> tuple[str | None, str | None]:
    url = (os.getenv("SUPABASE_URL") or "").strip()
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("SUPABASE_SECRET_KEY")
        or ""
    ).strip()
    if not url or not key:
        return None, None
    lower_url = url.lower()
    lower_key = key.lower()
    if any(m in lower_url for m in _PLACEHOLDER_MARKERS):
        return None, None
    if any(m in lower_key for m in _PLACEHOLDER_MARKERS):
        return None, None
    if not url.startswith(("https://", "http://")):
        return None, None
    return url, key


def is_supabase_configured() -> bool:
    """Mengembalikan True bila SUPABASE_URL dan service role key valid tersedia."""
    url, key = _get_supabase_credentials()
    return bool(url and key)


def get_supabase_client() -> Any | None:
    """Membuat atau menggunakan kembali singleton Supabase client (service role)."""
    global _supabase_client, _supabase_client_key
    url, key = _get_supabase_credentials()
    if not (url and key):
        return None

    cred_pair = (url, key)
    if _supabase_client is not None and _supabase_client_key == cred_pair:
        return _supabase_client

    from supabase import create_client

    _supabase_client = create_client(url, key)
    _supabase_client_key = cred_pair
    return _supabase_client


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def resolve_plans_path(custom_path: Path | str | None = None) -> Path:
    """Menentukan path file ``plans.json`` dari argumen eksplisit atau environment."""
    if custom_path is not None:
        return Path(custom_path)
    env_path = os.getenv("PLANS_DATA_PATH")
    if env_path:
        candidate = Path(env_path)
        if candidate.is_absolute():
            return candidate
        if (_BACKEND_DIR / candidate).exists() or not (_REPO_ROOT / candidate).exists():
            if (_BACKEND_DIR / candidate).exists():
                return _BACKEND_DIR / candidate
            if os.getenv("VERCEL"):
                return Path(tempfile.gettempdir()) / candidate.name
        return _REPO_ROOT / candidate
    return _DEFAULT_PLANS_PATH


def resolve_scenarios_path(custom_path: Path | str | None = None) -> Path:
    """Menentukan path file ``scenarios.json`` dari argumen eksplisit atau environment."""
    if custom_path is not None:
        return Path(custom_path)
    env_path = os.getenv("SCENARIOS_DATA_PATH")
    if env_path:
        candidate = Path(env_path)
        if candidate.is_absolute():
            return candidate
        if (_BACKEND_DIR / candidate).exists():
            return _BACKEND_DIR / candidate
        return _REPO_ROOT / candidate
    return _DEFAULT_SCENARIOS_PATH


# ---------------------------------------------------------------------------
# Local JSON helpers (fallback & isolated pytest runs)
# ---------------------------------------------------------------------------

def _load_plans_local(path: Path | str | None = None) -> list[dict[str, Any]]:
    target = resolve_plans_path(path)
    if not target.exists():
        return []
    raw_text = target.read_text(encoding="utf-8").strip()
    if not raw_text:
        return []
    data = json.loads(raw_text)
    plans = data.get("plans", [])
    return list(plans) if isinstance(plans, list) else []


def _write_plans_atomic(plans: list[dict[str, Any]], target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({"plans": plans}, indent=2, ensure_ascii=False) + "\n"
    fd, tmp_name = tempfile.mkstemp(dir=target.parent, prefix=".plans_", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as tmp_file:
            tmp_file.write(payload)
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_path, target)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


def _load_scenarios_local(scenarios_path: Path | str | None = None) -> list[dict[str, Any]]:
    target = resolve_scenarios_path(scenarios_path)
    raw = json.loads(target.read_text(encoding="utf-8"))
    scenarios = raw.get("scenarios", [])
    if not isinstance(scenarios, list):
        raise ValueError("Format 'scenarios' harus berupa list.")
    return list(scenarios)


# ---------------------------------------------------------------------------
# Supabase row <-> CargoLens record mappers
# ---------------------------------------------------------------------------

def _row_to_container_spec(row: dict[str, Any]) -> dict[str, Any]:
    length_cm = float(row["length_cm"])
    width_cm = float(row["width_cm"])
    height_cm = float(row["height_cm"])
    return {
        "type": str(row["code"]),
        "name": str(row.get("name") or row["code"]),
        "length_cm": length_cm,
        "width_cm": width_cm,
        "height_cm": height_cm,
        "length_m": round(length_cm / 100.0, 3),
        "width_m": round(width_cm / 100.0, 3),
        "height_m": round(height_cm / 100.0, 3),
        "volume_m3": round(float(row["volume_m3"]), 2),
        "max_payload_kg": float(row["max_payload_kg"]),
    }


def _row_to_scenario(row: dict[str, Any]) -> dict[str, Any]:
    expected_notes = row.get("expected_notes")
    expected_outcome = (
        "validation_failed"
        if isinstance(expected_notes, str) and "validation_failed" in expected_notes.lower()
        else "awaiting_human_approval"
    )
    return {
        "id": str(row["scenario_id"]),
        "name": str(row.get("title") or row["scenario_id"]),
        "description": str(row.get("description") or ""),
        "expected_outcome": expected_outcome,
        "expected_notes": expected_notes or "",
        "container_type": str(row.get("container_type") or "20GP"),
        "items": list(row.get("items") or []),
        "rules": dict(row.get("rules") or {}) if isinstance(row.get("rules"), dict) else {},
    }


def _row_to_plan_record(row: dict[str, Any]) -> dict[str, Any]:
    try:
        from backend.data.containers import get_container_spec
    except ModuleNotFoundError:
        from data.containers import get_container_spec

    ctype = str(row.get("container_type") or "20GP")
    spec = get_container_spec(ctype) or {
        "type": ctype,
        "length_cm": 0,
        "width_cm": 0,
        "height_cm": 0,
        "length_m": 0,
        "width_m": 0,
        "height_m": 0,
        "volume_m3": 0,
        "max_payload_kg": 0,
    }
    items = list(row.get("items") or [])
    pid = str(row["plan_id"])
    raw_rules = row.get("rules")
    if isinstance(raw_rules, dict):
        rules = deepcopy(raw_rules)
    else:
        rules = deepcopy(_plan_rules_cache.get(pid, {}))
    record: dict[str, Any] = {
        "plan_id": pid,
        "status": str(row.get("status") or "awaiting_human_approval"),
        "container_spec": spec,
        "placements": list(row.get("placements") or []),
        "metrics": dict(row.get("metrics") or {}),
        "risk_report": list(row.get("risk_report") or []),
        "agent_trace": list(row.get("agent_trace") or []),
        "recommendation": str(row.get("recommendation") or ""),
        "created_at": row.get("created_at"),
        "decided_at": row.get("updated_at")
        if row.get("status") in {"approved", "rejected"}
        else None,
        "note": row.get("decision_note"),
        "_input": {
            "container_type": ctype,
            "items": items,
            "rules": rules,
        },
    }
    if row.get("parent_plan_id"):
        record["parent_plan_id"] = row["parent_plan_id"]
    return record


def _plan_record_to_row(
    plan_record: dict[str, Any],
    *,
    include_rules: bool = True,
) -> dict[str, Any]:
    inp = plan_record.get("_input") or {}
    container_type = (
        (plan_record.get("container_spec") or {}).get("type")
        or inp.get("container_type")
        or "20GP"
    )
    now_iso = _utc_now_iso()
    row: dict[str, Any] = {
        "plan_id": str(plan_record["plan_id"]),
        "parent_plan_id": plan_record.get("parent_plan_id"),
        "container_type": str(container_type),
        "status": str(plan_record.get("status") or "awaiting_human_approval"),
        "items": list(inp.get("items") or []),
        "placements": list(plan_record.get("placements") or []),
        "metrics": dict(plan_record.get("metrics") or {}),
        "risk_report": list(plan_record.get("risk_report") or []),
        "agent_trace": list(plan_record.get("agent_trace") or []),
        "recommendation": str(plan_record.get("recommendation") or ""),
        "decision_note": plan_record.get("note"),
        "created_at": plan_record.get("created_at") or now_iso,
        "updated_at": plan_record.get("decided_at") or plan_record.get("created_at") or now_iso,
    }
    if include_rules:
        row["rules"] = dict(inp.get("rules") or {})
    return row


# ---------------------------------------------------------------------------
# Public storage API (Supabase primary, local JSON fallback)
# ---------------------------------------------------------------------------

def fetch_container_specs_from_supabase(
    *,
    force_refresh: bool = False,
) -> dict[str, dict[str, Any]] | None:
    """Membaca tabel ``container_specs`` dari Supabase dengan cache memori TTL 300 detik."""
    global _container_specs_cache, _container_specs_cache_key, _container_specs_cached_at
    url, key = _get_supabase_credentials()
    if not (url and key):
        return None
    cred_pair = (url, key)
    now = time.monotonic()
    if (
        not force_refresh
        and _container_specs_cache is not None
        and _container_specs_cache_key == cred_pair
        and (now - _container_specs_cached_at) < _CONTAINER_SPECS_TTL_SECONDS
    ):
        return deepcopy(_container_specs_cache)

    client = get_supabase_client()
    if client is None:
        return None
    resp = client.table("container_specs").select("*").execute()
    rows = getattr(resp, "data", None) or []
    if not rows:
        return None
    parsed = {str(row["code"]): _row_to_container_spec(row) for row in rows}
    _container_specs_cache = parsed
    _container_specs_cache_key = cred_pair
    _container_specs_cached_at = now
    return deepcopy(parsed)


def load_scenarios(
    scenarios_path: Path | str | None = None,
    *,
    use_supabase: bool = True,
    force_refresh: bool = False,
) -> list[dict[str, Any]]:
    """Membaca skenario uji dari ``cargo_scenarios`` Supabase (cache TTL 120s) atau fallback lokal."""
    global _scenarios_cache, _scenarios_cache_key, _scenarios_cached_at
    if use_supabase and is_supabase_configured():
        url, key = _get_supabase_credentials()
        cred_pair = (url or "", key or "")
        now = time.monotonic()
        if (
            not force_refresh
            and _scenarios_cache is not None
            and _scenarios_cache_key == cred_pair
            and (now - _scenarios_cached_at) < _SCENARIOS_TTL_SECONDS
        ):
            return deepcopy(_scenarios_cache)
        try:
            client = get_supabase_client()
            assert client is not None
            resp = (
                client.table("cargo_scenarios")
                .select("*")
                .order("scenario_id")
                .execute()
            )
            rows = getattr(resp, "data", None) or []
            if rows:
                parsed = [_row_to_scenario(row) for row in rows]
                _scenarios_cache = parsed
                _scenarios_cache_key = cred_pair
                _scenarios_cached_at = now
                return deepcopy(parsed)
        except Exception as exc:
            print(
                f"[CargoLens][Supabase scenarios] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )
    return _load_scenarios_local(scenarios_path)


def list_plan_ids(
    path: Path | str | None = None,
    *,
    use_supabase: bool = True,
) -> list[str]:
    """Mengambil daftar ``plan_id`` saja tanpa mengunduh payload JSONB besar."""
    if use_supabase and is_supabase_configured():
        try:
            client = get_supabase_client()
            assert client is not None
            resp = client.table("cargo_plans").select("plan_id").execute()
            rows = getattr(resp, "data", None) or []
            return [str(r["plan_id"]) for r in rows if r.get("plan_id")]
        except Exception as exc:
            print(
                f"[CargoLens][Supabase list_plan_ids] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )
    return [str(p.get("plan_id", "")) for p in _load_plans_local(path) if p.get("plan_id")]


def load_plans(
    path: Path | str | None = None,
    *,
    use_supabase: bool = True,
) -> list[dict[str, Any]]:
    """Membaca seluruh daftar rencana dari ``cargo_plans`` Supabase atau ``plans.json``."""
    if use_supabase and is_supabase_configured():
        try:
            client = get_supabase_client()
            assert client is not None
            resp = (
                client.table("cargo_plans")
                .select("*")
                .order("created_at", desc=True)
                .execute()
            )
            rows = getattr(resp, "data", None) or []
            return [_row_to_plan_record(row) for row in rows]
        except Exception as exc:
            print(
                f"[CargoLens][Supabase plans] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )
    return _load_plans_local(path)


def generate_plan_id(existing_plans: list[dict[str, Any]] | list[str]) -> str:
    """Menghasilkan ID unik berformat ``PLN-YYYYMMDD-NNN``."""
    today_prefix = f"PLN-{datetime.now(timezone.utc).strftime('%Y%m%d')}-"
    existing_ids = {
        str(entry) if isinstance(entry, str) else str(entry.get("plan_id", ""))
        for entry in existing_plans
    }
    max_seq = 0
    for pid in existing_ids:
        if pid.startswith(today_prefix):
            suffix = pid[len(today_prefix) :]
            if suffix.isdigit():
                max_seq = max(max_seq, int(suffix))
    next_seq = max_seq + 1
    candidate = f"{today_prefix}{next_seq:03d}"
    while candidate in existing_ids:
        next_seq += 1
        candidate = f"{today_prefix}{next_seq:03d}"
    return candidate


def save_plan(
    plan_record: dict[str, Any],
    path: Path | str | None = None,
    *,
    use_supabase: bool = True,
) -> dict[str, Any]:
    """Menyimpan rencana baru ke ``cargo_plans`` Supabase atau ``plans.json``."""
    global _cargo_plans_has_rules_col
    stored = deepcopy(plan_record)
    plan_id = str(stored["plan_id"])
    rules_value = deepcopy(dict((stored.get("_input") or {}).get("rules") or {}))
    _plan_rules_cache[plan_id] = rules_value

    if use_supabase and is_supabase_configured():
        try:
            client = get_supabase_client()
            assert client is not None
            if _cargo_plans_has_rules_col is not False:
                try:
                    row = _plan_record_to_row(stored, include_rules=True)
                    client.table("cargo_plans").upsert(row).execute()
                    _cargo_plans_has_rules_col = True
                    return stored
                except Exception as col_exc:
                    err_text = str(col_exc)
                    if "rules" in err_text.lower() or "PGRST204" in err_text:
                        _cargo_plans_has_rules_col = False
                        row_no_rules = _plan_record_to_row(stored, include_rules=False)
                        client.table("cargo_plans").upsert(row_no_rules).execute()
                        return stored
                    raise
            row_no_rules = _plan_record_to_row(stored, include_rules=False)
            client.table("cargo_plans").upsert(row_no_rules).execute()
            return stored
        except Exception as exc:
            print(
                f"[CargoLens][Supabase save_plan] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )

    target = resolve_plans_path(path)
    plans = _load_plans_local(target)
    plans.append(stored)
    _write_plans_atomic(plans, target)
    return deepcopy(stored)


def get_plan(
    plan_id: str,
    path: Path | str | None = None,
    *,
    use_supabase: bool = True,
) -> dict[str, Any] | None:
    """Mengambil salinan rencana berdasarkan ``plan_id``."""
    if use_supabase and is_supabase_configured():
        try:
            client = get_supabase_client()
            assert client is not None
            resp = (
                client.table("cargo_plans")
                .select("*")
                .eq("plan_id", plan_id)
                .limit(1)
                .execute()
            )
            rows = getattr(resp, "data", None) or []
            if rows:
                return _row_to_plan_record(rows[0])
            return None
        except Exception as exc:
            print(
                f"[CargoLens][Supabase get_plan] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )

    target = resolve_plans_path(path)
    for plan in _load_plans_local(target):
        if plan.get("plan_id") == plan_id:
            return deepcopy(plan)
    return None


def update_plan_decision(
    plan_id: str,
    status: str,
    note: str | None,
    decided_at: str,
    path: Path | str | None = None,
    *,
    use_supabase: bool = True,
) -> dict[str, Any] | None:
    """Memperbarui status keputusan Human-in-the-Loop pada rencana tertentu."""
    if use_supabase and is_supabase_configured():
        try:
            client = get_supabase_client()
            assert client is not None
            resp = (
                client.table("cargo_plans")
                .update(
                    {
                        "status": status,
                        "decision_note": note,
                        "updated_at": decided_at,
                    }
                )
                .eq("plan_id", plan_id)
                .execute()
            )
            rows = getattr(resp, "data", None) or []
            if rows:
                return _row_to_plan_record(rows[0])
            return None
        except Exception as exc:
            print(
                f"[CargoLens][Supabase update_plan_decision] Fallback ke lokal ({type(exc).__name__}): {exc}",
                file=sys.stderr,
                flush=True,
            )

    target = resolve_plans_path(path)
    plans = _load_plans_local(target)
    for plan in plans:
        if plan.get("plan_id") == plan_id:
            plan["status"] = status
            plan["note"] = note
            plan["decided_at"] = decided_at
            _write_plans_atomic(plans, target)
            return deepcopy(plan)
    return None


def get_chat_session(
    session_id: str,
    *,
    use_supabase: bool = True,
) -> dict[str, Any] | None:
    """Membaca riwayat sesi chat dari ``chat_sessions`` Supabase."""
    if not (use_supabase and is_supabase_configured()):
        return None
    try:
        client = get_supabase_client()
        assert client is not None
        resp = (
            client.table("chat_sessions")
            .select("*")
            .eq("session_id", session_id)
            .limit(1)
            .execute()
        )
        rows = getattr(resp, "data", None) or []
        return dict(rows[0]) if rows else None
    except Exception as exc:
        print(
            f"[CargoLens][Supabase get_chat_session] Error ({type(exc).__name__}): {exc}",
            file=sys.stderr,
            flush=True,
        )
        return None


def upsert_chat_session(
    session_id: str,
    history: list[dict[str, Any]],
    active_plan_id: str | None = None,
    *,
    use_supabase: bool = True,
) -> bool:
    """Menyimpan/memperbarui riwayat Chat-First Intake ke ``chat_sessions`` Supabase."""
    if not (use_supabase and is_supabase_configured()):
        return False
    try:
        client = get_supabase_client()
        assert client is not None
        now_iso = _utc_now_iso()
        client.table("chat_sessions").upsert(
            {
                "session_id": session_id,
                "history": history,
                "active_plan_id": active_plan_id,
                "updated_at": now_iso,
            }
        ).execute()
        return True
    except Exception as exc:
        print(
            f"[CargoLens][Supabase upsert_chat_session] Error ({type(exc).__name__}): {exc}",
            file=sys.stderr,
            flush=True,
        )
        return False
