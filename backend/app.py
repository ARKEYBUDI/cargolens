"""Flask API CargoLens dengan 4 endpoint sesuai kontrak .agents/BLUEPRINT.md."""

from __future__ import annotations

import json
import os
import sys
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_BACKEND_DIR = Path(__file__).resolve().parent
_REPO_ROOT = _BACKEND_DIR.parent
for _path_entry in (str(_REPO_ROOT), str(_BACKEND_DIR)):
    if _path_entry not in sys.path:
        sys.path.insert(0, _path_entry)

from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS

try:
    from backend.agent.orchestrator import run_chat_intake_agent, run_optimization_agent
    from backend.data.containers import VALID_CONTAINER_TYPES
    from backend.storage import (
        generate_plan_id,
        get_chat_session,
        get_plan,
        list_plan_ids,
        load_plans,
        load_scenarios,
        resolve_plans_path,
        save_plan,
        update_plan_decision,
        upsert_chat_session,
    )
except ModuleNotFoundError:
    from agent.orchestrator import run_chat_intake_agent, run_optimization_agent
    from data.containers import VALID_CONTAINER_TYPES
    from storage import (
        generate_plan_id,
        get_chat_session,
        get_plan,
        list_plan_ids,
        load_plans,
        load_scenarios,
        resolve_plans_path,
        save_plan,
        update_plan_decision,
        upsert_chat_session,
    )

load_dotenv(_REPO_ROOT / ".env", override=False)
load_dotenv(_BACKEND_DIR / ".env", override=False)

_DEFAULT_SCENARIOS_PATH = _BACKEND_DIR / "data" / "scenarios.json"
_PUBLIC_PLAN_KEYS: tuple[str, ...] = (
    "plan_id",
    "status",
    "container_spec",
    "placements",
    "metrics",
    "risk_report",
    "agent_trace",
    "recommendation",
    "duration_ms",
)


def _resolve_scenarios_path(custom_path: Path | str | None = None) -> Path:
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


def _parse_cors_origins() -> list[str] | str:
    raw = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").strip()
    if raw == "*":
        return "*"
    origins: list[str] = []
    for item in raw.split(","):
        origin = item.strip()
        if not origin:
            continue
        if origin not in origins:
            origins.append(origin)
        if "://localhost:" in origin:
            twin = origin.replace("://localhost:", "://127.0.0.1:")
            if twin not in origins:
                origins.append(twin)
        elif "://127.0.0.1:" in origin:
            twin = origin.replace("://127.0.0.1:", "://localhost:")
            if twin not in origins:
                origins.append(twin)
    return origins or ["http://localhost:5173", "http://127.0.0.1:5173"]


def _public_plan_response(plan_record: dict[str, Any]) -> dict[str, Any]:
    response = {key: plan_record[key] for key in _PUBLIC_PLAN_KEYS if key in plan_record}
    if "parent_plan_id" in plan_record:
        response["parent_plan_id"] = plan_record["parent_plan_id"]
    return response


def _plan_history_response(plan_record: dict[str, Any]) -> dict[str, Any]:
    """Menyertakan items, rules, dan timestamp untuk tab History."""
    response = _public_plan_response(plan_record)
    inp = plan_record.get("_input") or {}
    response["items"] = deepcopy(inp.get("items") or [])
    response["rules"] = deepcopy(inp.get("rules") or {})
    response["created_at"] = plan_record.get("created_at")
    response["decided_at"] = plan_record.get("decided_at")
    response["note"] = plan_record.get("note")
    return response


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_json_object() -> tuple[dict[str, Any] | None, tuple[Any, int] | None]:
    if not request.is_json:
        return None, (jsonify({"error": "Request body harus berformat application/json."}), 400)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return None, (jsonify({"error": "JSON payload rusak atau bukan objek."}), 400)
    return payload, None


def create_app(
    plans_path: Path | str | None = None,
    scenarios_path: Path | str | None = None,
) -> Flask:
    """Factory aplikasi Flask untuk pengujian maupun produksi (gunicorn)."""
    app = Flask(__name__)
    CORS(app, resources={r"/api/*": {"origins": _parse_cors_origins()}})

    app.config["PLANS_PATH"] = resolve_plans_path(plans_path)
    app.config["SCENARIOS_PATH"] = _resolve_scenarios_path(scenarios_path)
    app.config["USE_SUPABASE"] = plans_path is None and scenarios_path is None

    @app.get("/api/scenarios")
    def list_scenarios() -> tuple[Any, int]:
        target: Path = app.config["SCENARIOS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]
        try:
            scenarios = load_scenarios(target, use_supabase=use_sb)
            return jsonify({"scenarios": scenarios}), 200
        except Exception as exc:
            return jsonify({"error": f"Gagal membaca scenarios: {exc}"}), 500

    @app.get("/api/plans")
    def list_plans() -> tuple[Any, int]:
        target_plans: Path = app.config["PLANS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]
        try:
            plans = load_plans(target_plans, use_supabase=use_sb)
            return (
                jsonify({"plans": [_plan_history_response(plan) for plan in plans]}),
                200,
            )
        except Exception as exc:
            return jsonify({"error": f"Gagal membaca plans: {exc}"}), 500

    @app.post("/api/agent/optimize")
    def optimize_cargo() -> tuple[Any, int]:
        payload, err = _parse_json_object()
        if err is not None:
            return err
        assert payload is not None

        container_type = payload.get("container_type")
        items = payload.get("items")
        rules = payload.get("rules", {})

        if container_type not in VALID_CONTAINER_TYPES:
            return (
                jsonify(
                    {
                        "error": (
                            f"container_type {container_type!r} tidak valid. "
                            f"Pilihan valid: {', '.join(VALID_CONTAINER_TYPES)}."
                        )
                    }
                ),
                400,
            )
        if not isinstance(items, list) or len(items) == 0:
            return jsonify({"error": "Field 'items' wajib berupa list dan tidak boleh kosong."}), 400
        if rules is not None and not isinstance(rules, dict):
            return jsonify({"error": "Field 'rules' harus berupa objek JSON."}), 400

        effective_rules = deepcopy(rules) if isinstance(rules, dict) else {}
        agent_result = run_optimization_agent(
            container_type=container_type,
            items=items,
            rules=effective_rules,
            allow_container_upgrade=True,
        )

        target_plans: Path = app.config["PLANS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]
        plan_id = generate_plan_id(list_plan_ids(target_plans, use_supabase=use_sb))
        record = {
            "plan_id": plan_id,
            **agent_result,
            "created_at": _utc_now_iso(),
            "decided_at": None,
            "note": None,
            "_input": {
                "container_type": container_type,
                "items": deepcopy(items),
                "rules": effective_rules,
            },
        }
        save_plan(record, target_plans, use_supabase=use_sb)
        return jsonify(_public_plan_response(record)), 200

    @app.post("/api/agent/revise")
    def revise_plan() -> tuple[Any, int]:
        payload, err = _parse_json_object()
        if err is not None:
            return err
        assert payload is not None

        plan_id = payload.get("plan_id")
        new_container_type = payload.get("new_container_type")
        rule_overrides = payload.get("rule_overrides")

        if not isinstance(plan_id, str) or not plan_id.strip():
            return jsonify({"error": "Field 'plan_id' wajib diisi."}), 400
        if new_container_type is None and rule_overrides is None:
            return (
                jsonify(
                    {
                        "error": (
                            "Minimal salah satu dari 'new_container_type' atau "
                            "'rule_overrides' harus diberikan."
                        )
                    }
                ),
                400,
            )
        if new_container_type is not None and new_container_type not in VALID_CONTAINER_TYPES:
            return (
                jsonify(
                    {
                        "error": (
                            f"new_container_type {new_container_type!r} tidak valid. "
                            f"Pilihan valid: {', '.join(VALID_CONTAINER_TYPES)}."
                        )
                    }
                ),
                400,
            )
        if rule_overrides is not None and not isinstance(rule_overrides, dict):
            return jsonify({"error": "Field 'rule_overrides' harus berupa objek JSON."}), 400

        target_plans: Path = app.config["PLANS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]
        parent = get_plan(plan_id.strip(), target_plans, use_supabase=use_sb)
        if parent is None:
            return jsonify({"error": f"plan_id '{plan_id}' tidak ditemukan."}), 404

        parent_input = parent.get("_input") or {}
        source_items = deepcopy(parent_input.get("items", []))
        source_container = parent_input.get(
            "container_type",
            (parent.get("container_spec") or {}).get("type", "20GP"),
        )
        merged_rules = deepcopy(parent_input.get("rules") or {})
        if isinstance(rule_overrides, dict):
            merged_rules.update(rule_overrides)

        target_container = new_container_type if new_container_type is not None else source_container
        agent_result = run_optimization_agent(
            container_type=target_container,
            items=source_items,
            rules=merged_rules,
            allow_container_upgrade=(new_container_type is None),
        )

        new_plan_id = generate_plan_id(list_plan_ids(target_plans, use_supabase=use_sb))
        record = {
            "plan_id": new_plan_id,
            "parent_plan_id": parent["plan_id"],
            **agent_result,
            "created_at": _utc_now_iso(),
            "decided_at": None,
            "note": None,
            "_input": {
                "container_type": target_container,
                "items": source_items,
                "rules": merged_rules,
            },
        }
        save_plan(record, target_plans, use_supabase=use_sb)
        return jsonify(_public_plan_response(record)), 200

    @app.post("/api/plans/approve")
    def approve_or_reject_plan() -> tuple[Any, int]:
        payload, err = _parse_json_object()
        if err is not None:
            return err
        assert payload is not None

        plan_id = payload.get("plan_id")
        action = payload.get("action")
        note = payload.get("note")

        if not isinstance(plan_id, str) or not plan_id.strip():
            return jsonify({"error": "Field 'plan_id' wajib diisi."}), 400
        if action not in {"approve", "reject"}:
            return (
                jsonify({"error": "Field 'action' harus bernilai 'approve' atau 'reject'."}),
                400,
            )
        if note is not None and not isinstance(note, str):
            return jsonify({"error": "Field 'note' harus berupa string."}), 400

        target_plans: Path = app.config["PLANS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]
        plan = get_plan(plan_id.strip(), target_plans, use_supabase=use_sb)
        if plan is None:
            return jsonify({"error": f"plan_id '{plan_id}' tidak ditemukan."}), 404

        current_status = plan.get("status")
        if current_status in {"approved", "rejected"}:
            return (
                jsonify(
                    {
                        "error": (
                            f"Rencana '{plan_id}' sudah berstatus final '{current_status}' "
                            "dan tidak dapat diubah."
                        )
                    }
                ),
                409,
            )
        if current_status == "validation_failed" and action == "approve":
            return (
                jsonify(
                    {
                        "error": (
                            f"Rencana '{plan_id}' berstatus 'validation_failed' "
                            "dan tidak dapat di-approve."
                        )
                    }
                ),
                409,
            )

        new_status = "approved" if action == "approve" else "rejected"
        decided_at = _utc_now_iso()
        updated = update_plan_decision(
            plan_id=plan["plan_id"],
            status=new_status,
            note=note,
            decided_at=decided_at,
            path=target_plans,
            use_supabase=use_sb,
        )
        assert updated is not None
        return (
            jsonify(
                {
                    "plan_id": updated["plan_id"],
                    "status": updated["status"],
                    "note": updated["note"],
                    "decided_at": updated["decided_at"],
                }
            ),
            200,
        )

    @app.post("/api/agent/chat")
    def chat_intake() -> tuple[Any, int]:
        payload, err = _parse_json_object()
        if err is not None:
            return err
        assert payload is not None

        session_id = str(payload.get("session_id") or "default-session").strip()
        message = str(payload.get("message") or "")
        history = payload.get("history")
        current_items = payload.get("current_items")
        container_type = payload.get("container_type")
        active_plan_id = payload.get("active_plan_id")

        if history is not None and not isinstance(history, list):
            return jsonify({"error": "Field 'history' harus berupa list."}), 400
        if current_items is not None and not isinstance(current_items, list):
            return jsonify({"error": "Field 'current_items' harus berupa list."}), 400

        target_scenarios: Path = app.config["SCENARIOS_PATH"]
        target_plans: Path = app.config["PLANS_PATH"]
        use_sb: bool = app.config["USE_SUPABASE"]

        try:
            scenarios = load_scenarios(target_scenarios, use_supabase=use_sb)
        except Exception:
            scenarios = []

        stored_session = get_chat_session(session_id, use_supabase=use_sb)
        effective_history = (
            history
            if history is not None and len(history) > 0
            else list((stored_session or {}).get("history") or [])
        )
        effective_plan_id = (
            active_plan_id.strip()
            if isinstance(active_plan_id, str) and active_plan_id.strip()
            else (stored_session or {}).get("active_plan_id")
        )

        active_plan = (
            get_plan(effective_plan_id, target_plans, use_supabase=use_sb)
            if isinstance(effective_plan_id, str) and effective_plan_id.strip()
            else None
        )

        chat_result = run_chat_intake_agent(
            session_id=session_id,
            message=message,
            history=effective_history,
            current_items=current_items,
            container_type=container_type if isinstance(container_type, str) else None,
            active_plan_id=effective_plan_id if isinstance(effective_plan_id, str) else None,
            scenarios=scenarios,
            active_plan=active_plan,
        )

        # If chat triggered a fresh optimization, persist it so HITL endpoints work
        raw_opt = chat_result.get("optimization_result")
        new_active_plan_id = effective_plan_id
        if isinstance(raw_opt, dict):
            existing = load_plans(target_plans, use_supabase=use_sb)
            plan_id = generate_plan_id(existing)
            used_items = chat_result.get("selected_items") or current_items or []
            used_container = (
                (raw_opt.get("container_spec") or {}).get("type")
                or chat_result.get("container_type")
                or "20GP"
            )
            record = {
                "plan_id": plan_id,
                **raw_opt,
                "created_at": _utc_now_iso(),
                "decided_at": None,
                "note": None,
                "_input": {
                    "container_type": used_container,
                    "items": deepcopy(used_items),
                    "rules": {},
                },
            }
            save_plan(record, target_plans, use_supabase=use_sb)
            chat_result["optimization_result"] = _public_plan_response(record)
            new_active_plan_id = plan_id

        # Persist chat session history to Supabase if enabled
        updated_history = list(effective_history)
        if message and message != "__init__":
            if not updated_history or updated_history[-1].get("content") != message:
                updated_history.append({"role": "user", "content": message})
        if chat_result.get("reply"):
            updated_history.append({"role": "assistant", "content": chat_result["reply"]})
        upsert_chat_session(
            session_id=session_id,
            history=updated_history[-40:],
            active_plan_id=new_active_plan_id if isinstance(new_active_plan_id, str) else None,
            use_supabase=use_sb,
        )

        return jsonify(chat_result), 200

    return app


app = create_app()


if __name__ == "__main__":
    host = os.getenv("BACKEND_HOST", "0.0.0.0")
    port = int(os.getenv("BACKEND_PORT", "5000"))
    debug = os.getenv("FLASK_DEBUG", "0") == "1"
    app.run(host=host, port=port, debug=debug)
