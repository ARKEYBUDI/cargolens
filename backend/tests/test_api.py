"""Integration test untuk Flask API dan AI Agent Orchestrator CargoLens."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from backend.app import create_app

SCENARIOS_PATH = Path(__file__).resolve().parent.parent / "data" / "scenarios.json"
REQUIRED_PLAN_KEYS = {
    "plan_id",
    "status",
    "container_spec",
    "placements",
    "metrics",
    "risk_report",
    "agent_trace",
    "recommendation",
}
REQUIRED_PLACEMENT_KEYS = {"item_id", "x", "y", "z", "l", "w", "h", "risk_level"}
REQUIRED_TRACE_KEYS = {"step", "tool", "status", "summary"}
VALID_RISK_LEVELS = {"safe", "warning", "danger"}
VALID_TRACE_STATUSES = {"ok", "warning", "error", "skipped"}


def _load_scenarios() -> dict[str, dict[str, Any]]:
    data = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))
    return {entry["id"]: entry for entry in data["scenarios"]}


def _assert_contract(body: dict[str, Any]) -> None:
    assert REQUIRED_PLAN_KEYS.issubset(body.keys())
    assert body["status"] in {
        "awaiting_human_approval",
        "validation_failed",
        "approved",
        "rejected",
    }
    assert isinstance(body["container_spec"], dict)
    assert isinstance(body["metrics"], dict)
    assert {"volume_pct", "weight_kg", "payload_pct", "cog"} == set(body["metrics"].keys())
    assert {"x", "y", "z"} == set(body["metrics"]["cog"].keys())

    assert isinstance(body["placements"], list)
    for p in body["placements"]:
        assert set(p.keys()) == REQUIRED_PLACEMENT_KEYS
        assert p["risk_level"] in VALID_RISK_LEVELS

    assert isinstance(body["risk_report"], list)
    for entry in body["risk_report"]:
        assert {"code", "severity", "title", "detail", "affected_items"} == set(entry.keys())
        assert entry["severity"] in VALID_RISK_LEVELS

    assert isinstance(body["agent_trace"], list) and len(body["agent_trace"]) >= 1
    for idx, trace in enumerate(body["agent_trace"], start=1):
        assert set(trace.keys()) == REQUIRED_TRACE_KEYS
        assert trace["step"] == idx
        assert trace["status"] in VALID_TRACE_STATUSES

    assert isinstance(body["recommendation"], str) and len(body["recommendation"]) > 0
    assert "duration_ms" in body and isinstance(body["duration_ms"], int) and body["duration_ms"] >= 0


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    app = create_app(plans_path=tmp_path / "plans.json", scenarios_path=SCENARIOS_PATH)
    app.config["TESTING"] = True
    return app.test_client()


def test_get_scenarios(client) -> None:
    resp = client.get("/api/scenarios")
    assert resp.status_code == 200
    body = resp.get_json()
    assert "scenarios" in body
    ids = [s["id"] for s in body["scenarios"]]
    assert ids == ["S01", "S02", "S03", "S04", "S05"]


def test_optimize_s01_normal(client) -> None:
    s01 = _load_scenarios()["S01"]
    resp = client.post(
        "/api/agent/optimize",
        json={
            "container_type": s01["container_type"],
            "items": s01["items"],
            "rules": s01["rules"],
        },
    )
    assert resp.status_code == 200
    body = resp.get_json()
    _assert_contract(body)
    assert body["status"] == "awaiting_human_approval"
    assert body["container_spec"]["type"] == "20GP"
    assert len(body["placements"]) == 20
    assert all(p["risk_level"] == "safe" for p in body["placements"])
    assert body["risk_report"] == []
    tools = [t["tool"] for t in body["agent_trace"]]
    assert tools == ["validate_cargo_data", "run_3d_packing", "evaluate_risk_and_cog"]


def test_optimize_s02_self_correction_upgrade_40hc(client) -> None:
    s02 = _load_scenarios()["S02"]
    resp = client.post(
        "/api/agent/optimize",
        json={
            "container_type": s02["container_type"],
            "items": s02["items"],
            "rules": s02["rules"],
        },
    )
    assert resp.status_code == 200
    body = resp.get_json()
    _assert_contract(body)
    assert body["status"] == "awaiting_human_approval"
    assert body["container_spec"]["type"] == "40HC"
    assert len(body["placements"]) == 30
    assert len(body["agent_trace"]) <= 5
    assert any("40HC" in t["summary"] for t in body["agent_trace"])
    pack_20gp_count = sum(
        1 for t in body["agent_trace"] if t["tool"] == "run_3d_packing" and "20GP" in t["summary"]
    )
    assert pack_20gp_count == 1


def test_optimize_s03_validation_failed_b018_and_approve_blocked(client) -> None:
    s03 = _load_scenarios()["S03"]
    resp = client.post(
        "/api/agent/optimize",
        json={
            "container_type": s03["container_type"],
            "items": s03["items"],
            "rules": s03["rules"],
        },
    )
    assert resp.status_code == 200
    body = resp.get_json()
    _assert_contract(body)
    assert body["status"] == "validation_failed"
    assert body["placements"] == []
    assert len(body["agent_trace"]) == 1
    assert body["agent_trace"][0]["tool"] == "validate_cargo_data"
    assert body["agent_trace"][0]["status"] == "error"
    assert any(
        "B018" in r["detail"] and r["severity"] == "danger" for r in body["risk_report"]
    )

    # Approve on validation_failed must return 409 Conflict
    approve_resp = client.post(
        "/api/plans/approve",
        json={"plan_id": body["plan_id"], "action": "approve", "note": "Coba paksa"},
    )
    assert approve_resp.status_code == 409


def test_optimize_s05_self_correction_fragile_on_top(client) -> None:
    s05 = _load_scenarios()["S05"]
    resp = client.post(
        "/api/agent/optimize",
        json={
            "container_type": s05["container_type"],
            "items": s05["items"],
            "rules": {},
        },
    )
    assert resp.status_code == 200
    body = resp.get_json()
    _assert_contract(body)
    assert body["status"] == "awaiting_human_approval"
    assert any("fragile_on_top" in t["summary"] for t in body["agent_trace"])
    codes = {r["code"] for r in body["risk_report"]}
    assert "COMPATIBILITY_CONFLICT" in codes
    assert "FRAGILE_STACK_VIOLATION" not in codes
    assert "MAX_STACK_EXCEEDED" not in codes


def test_revise_and_approve_lifecycle(client) -> None:
    s01 = _load_scenarios()["S01"]
    opt_resp = client.post(
        "/api/agent/optimize",
        json={"container_type": "20GP", "items": s01["items"], "rules": {}},
    )
    assert opt_resp.status_code == 200
    plan_1 = opt_resp.get_json()
    plan_id_1 = plan_1["plan_id"]

    rev_resp = client.post(
        "/api/agent/revise",
        json={
            "plan_id": plan_id_1,
            "new_container_type": "40GP",
            "rule_overrides": {"forbid_rotation": True},
        },
    )
    assert rev_resp.status_code == 200
    plan_2 = rev_resp.get_json()
    _assert_contract(plan_2)
    plan_id_2 = plan_2["plan_id"]
    assert plan_id_2 != plan_id_1
    assert plan_2["parent_plan_id"] == plan_id_1
    assert plan_2["container_spec"]["type"] == "40GP"

    app_resp = client.post(
        "/api/plans/approve",
        json={
            "plan_id": plan_id_2,
            "action": "approve",
            "note": "Disetujui supervisor",
        },
    )
    assert app_resp.status_code == 200
    decision = app_resp.get_json()
    assert decision["plan_id"] == plan_id_2
    assert decision["status"] == "approved"
    assert decision["note"] == "Disetujui supervisor"
    datetime.fromisoformat(decision["decided_at"].replace("Z", "+00:00"))

    # Re-approving a final plan returns 409 Conflict
    repeat_resp = client.post(
        "/api/plans/approve",
        json={"plan_id": plan_id_2, "action": "reject"},
    )
    assert repeat_resp.status_code == 409

    # GET /api/plans returns both plans including updated approved status
    list_resp = client.get("/api/plans")
    assert list_resp.status_code == 200
    plans_list = list_resp.get_json()["plans"]
    by_id = {p["plan_id"]: p for p in plans_list}
    assert plan_id_1 in by_id
    assert plan_id_2 in by_id
    assert by_id[plan_id_2]["status"] == "approved"
    assert isinstance(by_id[plan_id_2].get("items"), list) and len(by_id[plan_id_2]["items"]) > 0
    assert by_id[plan_id_2].get("created_at")


def test_chained_revisions_preserve_rules(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    plans_file = tmp_path / "plans.json"
    app = create_app(plans_path=plans_file, scenarios_path=SCENARIOS_PATH)
    app.config["TESTING"] = True
    test_client = app.test_client()

    s01 = _load_scenarios()["S01"]
    opt_resp = test_client.post(
        "/api/agent/optimize",
        json={"container_type": "20GP", "items": s01["items"], "rules": {}},
    )
    assert opt_resp.status_code == 200
    plan_1 = opt_resp.get_json()

    rev1_resp = test_client.post(
        "/api/agent/revise",
        json={
            "plan_id": plan_1["plan_id"],
            "rule_overrides": {"forbid_rotation": True},
        },
    )
    assert rev1_resp.status_code == 200
    plan_2 = rev1_resp.get_json()

    rev2_resp = test_client.post(
        "/api/agent/revise",
        json={
            "plan_id": plan_2["plan_id"],
            "new_container_type": "40HC",
        },
    )
    assert rev2_resp.status_code == 200
    plan_3 = rev2_resp.get_json()
    assert plan_3["container_spec"]["type"] == "40HC"

    stored = json.loads(plans_file.read_text(encoding="utf-8"))["plans"]
    by_id = {p["plan_id"]: p for p in stored}
    assert by_id[plan_2["plan_id"]]["_input"]["rules"].get("forbid_rotation") is True
    assert by_id[plan_3["plan_id"]]["_input"]["rules"].get("forbid_rotation") is True


def test_error_status_codes_400_and_404(client) -> None:
    # optimize 400
    assert (
        client.post(
            "/api/agent/optimize",
            json={"container_type": "INVALID", "items": [{"id": "A"}]},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/agent/optimize",
            json={"container_type": "20GP", "items": []},
        ).status_code
        == 400
    )

    # revise 400 & 404
    assert (
        client.post(
            "/api/agent/revise",
            json={"plan_id": "PLN-MISSING"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/agent/revise",
            json={"plan_id": "PLN-MISSING", "new_container_type": "40GP"},
        ).status_code
        == 404
    )

    # approve 400 & 404
    assert (
        client.post(
            "/api/plans/approve",
            json={"plan_id": "PLN-MISSING", "action": "invalid"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/plans/approve",
            json={"plan_id": "PLN-MISSING", "action": "reject"},
        ).status_code
        == 404
    )


def test_agent_chat_intake_and_revision_intent(client) -> None:
    # 1. Opening greeting — does NOT run packing
    init_resp = client.post(
        "/api/agent/chat",
        json={"session_id": "s-test", "message": "__init__", "history": []},
    )
    assert init_resp.status_code == 200
    init_body = init_resp.get_json()
    assert init_body["ready_to_visualize"] is False
    assert init_body["optimization_result"] is None
    assert len(init_body["quick_replies"]) == 4

    # 2. Container guidance without cargo items — does NOT run packing
    guide_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Bantu Pilihkan Kontainer",
            "history": [],
        },
    )
    assert guide_resp.status_code == 200
    guide_body = guide_resp.get_json()
    assert guide_body["ready_to_visualize"] is False
    assert guide_body["optimization_result"] is None
    assert "40HC" in guide_body["reply"]

    # 3. Selecting S02 triggers full optimization pipeline & persists plan
    s02_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Uji Skenario S02 (Overload)",
            "history": [],
        },
    )
    assert s02_resp.status_code == 200
    s02_body = s02_resp.get_json()
    assert s02_body["ready_to_visualize"] is True
    assert s02_body["selected_scenario_id"] == "S02"
    opt = s02_body["optimization_result"]
    _assert_contract(opt)
    assert opt["container_spec"]["type"] == "40HC"
    assert len(opt["placements"]) == 30

    # 4. Follow-up revision request returns revision_intent for /api/agent/revise
    rev_intent_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Pindahkan barang rapuh ke atas dan ganti ke 40GP",
            "history": [],
            "active_plan_id": opt["plan_id"],
        },
    )
    assert rev_intent_resp.status_code == 200
    rev_intent_body = rev_intent_resp.get_json()
    assert rev_intent_body["ready_to_visualize"] is True
    assert rev_intent_body["revision_intent"] == {
        "new_container_type": "40GP",
        "rule_overrides": {"fragile_on_top": True},
    }

    # 5. Selecting S03 stops at validation_failed
    s03_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Coba S03",
            "history": [],
        },
    )
    assert s03_resp.status_code == 200
    s03_body = s03_resp.get_json()
    assert s03_body["optimization_result"]["status"] == "validation_failed"

    # 6. Pure question with current_items present MUST NOT trigger packing
    s01_items = _load_scenarios()["S01"]["items"]
    q_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Apa beda 20GP dan 40HC?",
            "history": [],
            "current_items": s01_items,
            "container_type": "20GP",
        },
    )
    assert q_resp.status_code == 200
    q_body = q_resp.get_json()
    assert q_body["ready_to_visualize"] is False
    assert q_body["optimization_result"] is None

    # 7. Natural scenario phrase ("skenario 2") recognized as S02
    nat_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "tolong jalankan skenario 2",
            "history": [],
        },
    )
    assert nat_resp.status_code == 200
    assert nat_resp.get_json()["selected_scenario_id"] == "S02"

    # 8. Stale active_plan_id recovers cleanly using current_items instead of 404
    stale_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Ganti ke 40GP",
            "history": [],
            "active_plan_id": "PLN-STALE-999",
            "current_items": s01_items,
            "container_type": "20GP",
        },
    )
    assert stale_resp.status_code == 200
    stale_body = stale_resp.get_json()
    assert stale_body["ready_to_visualize"] is True
    assert stale_body["revision_intent"] is None
    assert stale_body["optimization_result"]["container_spec"]["type"] == "40GP"

    # 9. Question about active plan answers contextually without revising
    ctx_q_resp = client.post(
        "/api/agent/chat",
        json={
            "session_id": "s-test",
            "message": "Kenapa masih berisiko?",
            "history": [],
            "active_plan_id": opt["plan_id"],
        },
    )
    assert ctx_q_resp.status_code == 200
    ctx_q_body = ctx_q_resp.get_json()
    assert ctx_q_body["ready_to_visualize"] is False
    assert ctx_q_body["revision_intent"] is None
    assert "OVER_PAYLOAD" in ctx_q_body["reply"] or "risiko" in ctx_q_body["reply"].lower()
