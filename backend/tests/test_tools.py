"""Unit test deterministik untuk backend/data/containers.py dan backend/tools/."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from backend.data.containers import CONTAINERS, VALID_CONTAINER_TYPES, get_container_spec
from backend.tools.packer import run_3d_packing
from backend.tools.risk_evaluator import evaluate_risk_and_cog
from backend.tools.validator import validate_cargo_data

EPS = 1e-6
SCENARIOS_PATH = Path(__file__).resolve().parent.parent / "data" / "scenarios.json"


def _load_scenarios() -> dict[str, dict[str, Any]]:
    data = json.loads(SCENARIOS_PATH.read_text(encoding="utf-8"))
    return {entry["id"]: entry for entry in data["scenarios"]}


def _boxes_overlap(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return (
        a["x"] < b["x"] + b["l"] - EPS
        and a["x"] + a["l"] > b["x"] + EPS
        and a["y"] < b["y"] + b["h"] - EPS
        and a["y"] + a["h"] > b["y"] + EPS
        and a["z"] < b["z"] + b["w"] - EPS
        and a["z"] + a["w"] > b["z"] + EPS
    )


def _assert_valid_geometry(placements: list[dict[str, Any]], spec: dict[str, Any]) -> None:
    cl, cw, ch = spec["length_m"], spec["width_m"], spec["height_m"]
    for i, p in enumerate(placements):
        assert p["x"] >= -EPS
        assert p["y"] >= -EPS
        assert p["z"] >= -EPS
        assert p["x"] + p["l"] <= cl + EPS
        assert p["y"] + p["h"] <= ch + EPS
        assert p["z"] + p["w"] <= cw + EPS
        for j in range(i + 1, len(placements)):
            assert not _boxes_overlap(p, placements[j]), f"Collision between {p} and {placements[j]}"


def _assert_supported(placements: list[dict[str, Any]]) -> None:
    for p in placements:
        if p["y"] <= EPS:
            continue
        supported_area = 0.0
        for lower in placements:
            if abs((lower["y"] + lower["h"]) - p["y"]) > EPS:
                continue
            dx = max(0.0, min(p["x"] + p["l"], lower["x"] + lower["l"]) - max(p["x"], lower["x"]))
            dz = max(0.0, min(p["z"] + p["w"], lower["z"] + lower["w"]) - max(p["z"], lower["z"]))
            supported_area += dx * dz
        assert supported_area + EPS >= 0.70 * (p["l"] * p["w"]), f"Unsupported box: {p}"


def test_container_specs_iso() -> None:
    assert VALID_CONTAINER_TYPES == ("20GP", "40GP", "40HC")
    assert CONTAINERS["20GP"]["length_cm"] == 589.8
    assert CONTAINERS["20GP"]["width_cm"] == 235.0
    assert CONTAINERS["20GP"]["height_cm"] == 239.0
    assert CONTAINERS["20GP"]["max_payload_kg"] == 28100.0

    assert CONTAINERS["40GP"]["length_cm"] == 1203.2
    assert CONTAINERS["40GP"]["width_cm"] == 235.0
    assert CONTAINERS["40GP"]["height_cm"] == 239.0
    assert CONTAINERS["40GP"]["max_payload_kg"] == 26750.0

    assert CONTAINERS["40HC"]["length_cm"] == 1203.2
    assert CONTAINERS["40HC"]["width_cm"] == 235.0
    assert CONTAINERS["40HC"]["height_cm"] == 269.5
    assert CONTAINERS["40HC"]["max_payload_kg"] == 26560.0

    spec = get_container_spec("20GP")
    assert spec is not None
    spec["max_payload_kg"] = 0
    assert CONTAINERS["20GP"]["max_payload_kg"] == 28100.0
    assert get_container_spec("99XX") is None


def test_s01_normal_low_risk() -> None:
    s01 = _load_scenarios()["S01"]
    validation = validate_cargo_data(s01["items"], s01["container_type"])
    assert validation["valid"] is True

    pack = run_3d_packing(s01["container_type"], s01["items"], s01.get("rules"))
    assert pack["placed_count"] == 20
    assert pack["unplaced_count"] == 0
    _assert_valid_geometry(pack["placements"], pack["container_spec"])
    _assert_supported(pack["placements"])

    risk = evaluate_risk_and_cog(pack["placements"], s01["items"], pack["container_spec"])
    assert risk["global_risk_level"] == "low"
    assert risk["risk_report"] == []
    assert all(p["risk_level"] == "low" for p in risk["placements"])


def test_s02_over_payload_and_over_volume() -> None:
    s02 = _load_scenarios()["S02"]
    validation = validate_cargo_data(s02["items"], s02["container_type"])
    assert validation["valid"] is True

    pack = run_3d_packing(s02["container_type"], s02["items"], s02.get("rules"))
    assert pack["unplaced_count"] > 0
    _assert_valid_geometry(pack["placements"], pack["container_spec"])
    _assert_supported(pack["placements"])

    risk = evaluate_risk_and_cog(pack["placements"], s02["items"], pack["container_spec"])
    assert risk["global_risk_level"] == "high"
    codes = {entry["code"] for entry in risk["risk_report"]}
    assert "OVER_PAYLOAD" in codes
    assert "OVER_VOLUME" in codes


def test_s03_missing_data_b018_and_validator_edges() -> None:
    s03 = _load_scenarios()["S03"]
    validation = validate_cargo_data(s03["items"], s03["container_type"])
    assert validation["valid"] is False
    assert any(
        err["item_id"] == "B018" and err["field"] == "length_cm" for err in validation["errors"]
    )
    assert "B018" in validation["errors"][0]["message"]

    # Edge cases
    bad_container = validate_cargo_data(s03["items"][:1], "INVALID")
    assert bad_container["valid"] is False
    assert bad_container["errors"][0]["code"] == "INVALID_CONTAINER_TYPE"

    bad_qty_weight = validate_cargo_data(
        [
            {
                "id": "X001",
                "name": "Bad Item",
                "qty": 0,
                "length_cm": 50,
                "width_cm": -10,
                "height_cm": "",
                "weight_kg": 0,
            }
        ],
        "20GP",
    )
    assert bad_qty_weight["valid"] is False
    error_fields = {err["field"] for err in bad_qty_weight["errors"]}
    assert {"qty", "width_cm", "height_cm", "weight_kg"}.issubset(error_fields)


def test_s04_uneven_weight_cog_imbalance() -> None:
    s04 = _load_scenarios()["S04"]
    validation = validate_cargo_data(s04["items"], s04["container_type"])
    assert validation["valid"] is True

    pack = run_3d_packing(s04["container_type"], s04["items"], s04.get("rules"))
    assert pack["placed_count"] == 18
    assert pack["unplaced_count"] == 0
    _assert_valid_geometry(pack["placements"], pack["container_spec"])
    _assert_supported(pack["placements"])

    risk = evaluate_risk_and_cog(pack["placements"], s04["items"], pack["container_spec"])
    assert risk["global_risk_level"] == "high"
    assert risk["balance"]["longitudinal_offset_pct"] > 15.0
    cog_findings = [entry for entry in risk["risk_report"] if entry["code"] == "COG_IMBALANCE"]
    assert len(cog_findings) == 1
    assert "B021" in cog_findings[0]["affected_items"]


def test_s05_fragile_stacking_and_compatibility_conflict() -> None:
    s05 = _load_scenarios()["S05"]
    validation = validate_cargo_data(s05["items"], s05["container_type"])
    assert validation["valid"] is True

    pack_default = run_3d_packing(s05["container_type"], s05["items"], rules={})
    assert pack_default["placed_count"] == 20
    _assert_valid_geometry(pack_default["placements"], pack_default["container_spec"])
    _assert_supported(pack_default["placements"])

    risk_default = evaluate_risk_and_cog(
        pack_default["placements"], s05["items"], pack_default["container_spec"]
    )
    assert risk_default["global_risk_level"] == "high"
    default_codes = {entry["code"] for entry in risk_default["risk_report"]}
    assert "COMPATIBILITY_CONFLICT" in default_codes
    assert {"FRAGILE_STACK_VIOLATION", "MAX_STACK_EXCEEDED"} & default_codes

    # With fragile_on_top rule, fragile/max_stack violations should disappear
    pack_safe_stack = run_3d_packing(
        s05["container_type"], s05["items"], rules={"fragile_on_top": True}
    )
    assert pack_safe_stack["placed_count"] == 20
    _assert_valid_geometry(pack_safe_stack["placements"], pack_safe_stack["container_spec"])
    _assert_supported(pack_safe_stack["placements"])

    risk_safe_stack = evaluate_risk_and_cog(
        pack_safe_stack["placements"], s05["items"], pack_safe_stack["container_spec"]
    )
    safe_codes = {entry["code"] for entry in risk_safe_stack["risk_report"]}
    assert "COMPATIBILITY_CONFLICT" in safe_codes
    assert "FRAGILE_STACK_VIOLATION" not in safe_codes
    assert "MAX_STACK_EXCEEDED" not in safe_codes


def test_packer_rules_forbid_rotation_and_locked_zone() -> None:
    items = [
        {
            "id": "R001",
            "name": "Long Crate",
            "qty": 2,
            "length_cm": 150,
            "width_cm": 100,
            "height_cm": 100,
            "weight_kg": 200,
            "category": "general",
            "fragile": False,
            "max_stack": 1,
        }
    ]
    locked_zone = {"x_min": 0.0, "x_max": 2.0, "z_min": 0.0, "z_max": 1.2}
    pack = run_3d_packing(
        "20GP",
        items,
        rules={"forbid_rotation": True, "locked_zone": locked_zone},
    )
    assert pack["placed_count"] == 2
    assert all(p["rotated"] is False for p in pack["placements"])
    _assert_valid_geometry(pack["placements"], pack["container_spec"])

    zone_box = {
        "x": 0.0,
        "y": 0.0,
        "z": 0.0,
        "l": 2.0,
        "w": 1.2,
        "h": pack["container_spec"]["height_m"],
    }
    for p in pack["placements"]:
        assert not _boxes_overlap(p, zone_box)
