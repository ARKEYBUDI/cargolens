"""Evaluasi risiko, keseimbangan CoG, batas tumpukan, dan kompatibilitas kargo."""

from __future__ import annotations

import math
from typing import Any

EPS = 1e-6

_RISK_ORDER: dict[str, int] = {"low": 0, "medium": 1, "high": 2}

_FOOD_CATEGORIES: frozenset[str] = frozenset({"food", "beverage", "perishable"})
_CHEMICAL_CATEGORIES: frozenset[str] = frozenset(
    {"chemical", "cleaning", "detergent", "bleach", "hazmat"}
)


def _max_risk(current: str, candidate: str) -> str:
    return candidate if _RISK_ORDER[candidate] > _RISK_ORDER[current] else current


def _compatibility_group(category: str) -> str | None:
    normalized = category.strip().lower()
    if normalized in _FOOD_CATEGORIES:
        return "food"
    if normalized in _CHEMICAL_CATEGORIES:
        return "chemical"
    return None


def _overlap_length(a_min: float, a_max: float, b_min: float, b_max: float) -> float:
    return max(0.0, min(a_max, b_max) - max(a_min, b_min))


def _box_distance_3d(a: dict[str, Any], b: dict[str, Any]) -> float:
    dx = max(0.0, a["x"] - (b["x"] + b["l"]), b["x"] - (a["x"] + a["l"]))
    dy = max(0.0, a["y"] - (b["y"] + b["h"]), b["y"] - (a["y"] + a["h"]))
    dz = max(0.0, a["z"] - (b["z"] + b["w"]), b["z"] - (a["z"] + a["w"]))
    return math.sqrt(dx * dx + dy * dy + dz * dz)


def _build_item_lookup(items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {str(item["id"]): item for item in items}


def _compute_unit_counts(items: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for item in items:
        item_id = str(item["id"])
        counts[item_id] = counts.get(item_id, 0) + int(item.get("qty", 0))
    return counts


def _compute_cog_and_balance(
    placements: list[dict[str, Any]],
    container_spec: dict[str, Any],
) -> tuple[dict[str, float], dict[str, float], float]:
    container_l = float(container_spec["length_m"])
    container_w = float(container_spec["width_m"])
    container_h = float(container_spec["height_m"])

    total_weight = sum(float(p.get("weight_kg", 0.0)) for p in placements)
    if not placements or total_weight <= 0.0:
        return (
            {"x": 0.0, "y": 0.0, "z": 0.0},
            {
                "longitudinal_offset_pct": 0.0,
                "lateral_offset_pct": 0.0,
                "vertical_ratio_pct": 0.0,
            },
            0.0,
        )

    weighted_x = 0.0
    weighted_y = 0.0
    weighted_z = 0.0
    for p in placements:
        w_kg = float(p.get("weight_kg", 0.0))
        cx = p["x"] + p["l"] / 2.0
        cy = p["y"] + p["h"] / 2.0
        cz = p["z"] + p["w"] / 2.0
        weighted_x += cx * w_kg
        weighted_y += cy * w_kg
        weighted_z += cz * w_kg

    cog_x = weighted_x / total_weight
    cog_y = weighted_y / total_weight
    cog_z = weighted_z / total_weight

    longitudinal_offset_pct = (
        (abs(cog_x - container_l / 2.0) / container_l) * 100.0 if container_l > 0 else 0.0
    )
    lateral_offset_pct = (
        (abs(cog_z - container_w / 2.0) / container_w) * 100.0 if container_w > 0 else 0.0
    )
    vertical_ratio_pct = (cog_y / container_h) * 100.0 if container_h > 0 else 0.0

    return (
        {
            "x": round(cog_x, 3),
            "y": round(cog_y, 3),
            "z": round(cog_z, 3),
        },
        {
            "longitudinal_offset_pct": round(longitudinal_offset_pct, 2),
            "lateral_offset_pct": round(lateral_offset_pct, 2),
            "vertical_ratio_pct": round(vertical_ratio_pct, 2),
        },
        total_weight,
    )


def _compute_support_graph(placements: list[dict[str, Any]]) -> dict[int, list[int]]:
    above: dict[int, list[int]] = {i: [] for i in range(len(placements))}
    for lower_idx, lower in enumerate(placements):
        lower_top = lower["y"] + lower["h"]
        for upper_idx, upper in enumerate(placements):
            if lower_idx == upper_idx:
                continue
            if abs(upper["y"] - lower_top) > EPS:
                continue
            dx = _overlap_length(
                lower["x"], lower["x"] + lower["l"], upper["x"], upper["x"] + upper["l"]
            )
            dz = _overlap_length(
                lower["z"], lower["z"] + lower["w"], upper["z"], upper["z"] + upper["w"]
            )
            if dx * dz > EPS:
                above[lower_idx].append(upper_idx)
    return above


def _max_levels_above(node: int, above: dict[int, list[int]], memo: dict[int, int]) -> int:
    if node in memo:
        return memo[node]
    children = above[node]
    if not children:
        memo[node] = 0
        return 0
    depth = 1 + max(_max_levels_above(child, above, memo) for child in children)
    memo[node] = depth
    return depth


def evaluate_risk_and_cog(
    placements: list[dict[str, Any]],
    items: list[dict[str, Any]],
    container_spec: dict[str, Any],
) -> dict[str, Any]:
    """Mengevaluasi CoG 3D, kapasitas, batas tumpukan, dan konflik kompatibilitas."""
    item_lookup = _build_item_lookup(items)
    requested_counts = _compute_unit_counts(items)
    item_risk_levels: dict[str, str] = {str(item["id"]): "low" for item in items}
    risk_report: list[dict[str, Any]] = []

    def add_risk(
        code: str,
        severity: str,
        title: str,
        detail: str,
        affected_items: list[str],
    ) -> None:
        unique_affected = sorted({str(i) for i in affected_items})
        risk_report.append(
            {
                "code": code,
                "severity": severity,
                "title": title,
                "detail": detail,
                "affected_items": unique_affected,
            }
        )
        for item_id in unique_affected:
            item_risk_levels[item_id] = _max_risk(item_risk_levels.get(item_id, "low"), severity)

    container_l = float(container_spec["length_m"])
    container_w = float(container_spec["width_m"])
    container_vol = float(container_spec["volume_m3"])
    max_payload = float(container_spec["max_payload_kg"])

    cog, balance, placed_weight = _compute_cog_and_balance(placements, container_spec)
    placed_volume = sum(p["l"] * p["w"] * p["h"] for p in placements)
    requested_weight = sum(float(i["weight_kg"]) * int(i["qty"]) for i in items)
    requested_volume = sum(
        (float(i["length_cm"]) * float(i["width_cm"]) * float(i["height_cm"]) / 1_000_000.0)
        * int(i["qty"])
        for i in items
    )

    payload_pct = (placed_weight / max_payload) * 100.0 if max_payload > 0 else 0.0
    requested_payload_pct = (requested_weight / max_payload) * 100.0 if max_payload > 0 else 0.0
    volume_pct = (placed_volume / container_vol) * 100.0 if container_vol > 0 else 0.0
    requested_volume_pct = (requested_volume / container_vol) * 100.0 if container_vol > 0 else 0.0

    # 1. Payload capacity checks
    if placed_weight > max_payload + EPS or requested_weight > max_payload + EPS:
        heavy_items = sorted(
            [str(i["id"]) for i in items],
            key=lambda iid: float(item_lookup[iid]["weight_kg"]) * int(item_lookup[iid]["qty"]),
            reverse=True,
        )
        add_risk(
            "OVER_PAYLOAD",
            "high",
            "Payload capacity exceeded",
            (
                f"Total berat diminta {requested_weight:.2f} kg ({requested_payload_pct:.2f}%) "
                f"melebihi batas payload kontainer {max_payload:.2f} kg "
                f"(berat terpasang {placed_weight:.2f} kg / {payload_pct:.2f}%)."
            ),
            heavy_items,
        )
    elif payload_pct > 90.0:
        add_risk(
            "HIGH_PAYLOAD_UTILIZATION",
            "medium",
            "High payload utilization",
            (
                f"Utilisasi berat mencapai {payload_pct:.2f}% "
                f"({placed_weight:.2f} kg dari {max_payload:.2f} kg)."
            ),
            [str(i["id"]) for i in items],
        )

    # 2. Volume / unplaced items checks
    placed_counts: dict[str, int] = {}
    for p in placements:
        iid = str(p["item_id"])
        placed_counts[iid] = placed_counts.get(iid, 0) + 1

    unplaced_item_ids = [
        iid for iid, req_qty in requested_counts.items() if placed_counts.get(iid, 0) < req_qty
    ]
    if unplaced_item_ids or requested_volume > container_vol + EPS:
        affected = unplaced_item_ids if unplaced_item_ids else [str(i["id"]) for i in items]
        total_req_units = sum(requested_counts.values())
        unplaced_count = total_req_units - len(placements)
        add_risk(
            "OVER_VOLUME",
            "high",
            "Container volume exceeded / unplaced cargo",
            (
                f"Volume diminta {requested_volume:.2f} m3 ({requested_volume_pct:.2f}%) "
                f"terhadap kapasitas {container_vol:.2f} m3; "
                f"{unplaced_count} dari {total_req_units} unit tidak muat."
            ),
            affected,
        )

    # 3. CoG balance checks
    if placements and placed_weight > 0:
        long_pct = balance["longitudinal_offset_pct"]
        lat_pct = balance["lateral_offset_pct"]
        vert_pct = balance["vertical_ratio_pct"]

        max_horiz_pct = max(long_pct, lat_pct)
        if max_horiz_pct > 10.0:
            severity = "high" if max_horiz_pct > 15.0 else "medium"
            dominant_items: list[str] = []
            if long_pct >= lat_pct:
                mid_x = container_l / 2.0
                on_heavy_side = cog["x"] < mid_x
                dominant_items = [
                    str(p["item_id"])
                    for p in placements
                    if ((p["x"] + p["l"] / 2.0) < mid_x) == on_heavy_side
                ]
            else:
                mid_z = container_w / 2.0
                on_heavy_side = cog["z"] < mid_z
                dominant_items = [
                    str(p["item_id"])
                    for p in placements
                    if ((p["z"] + p["w"] / 2.0) < mid_z) == on_heavy_side
                ]
            # Prioritize heaviest item IDs in the dominant half
            if dominant_items:
                max_unit_weight = max(
                    float(item_lookup.get(iid, {}).get("weight_kg", 0.0)) for iid in dominant_items
                )
                heavy_dominant = [
                    iid
                    for iid in set(dominant_items)
                    if float(item_lookup.get(iid, {}).get("weight_kg", 0.0)) >= max_unit_weight * 0.5
                ]
                dominant_items = heavy_dominant or list(set(dominant_items))

            add_risk(
                "COG_IMBALANCE",
                severity,
                "Center of Gravity imbalance",
                (
                    f"Deviasi CoG longitudinal {long_pct:.2f}% dan lateral {lat_pct:.2f}% "
                    f"(posisi CoG: x={cog['x']:.3f}m, y={cog['y']:.3f}m, z={cog['z']:.3f}m)."
                ),
                dominant_items,
            )

        if vert_pct > 60.0:
            high_items = [str(p["item_id"]) for p in placements if p["y"] > EPS]
            add_risk(
                "HIGH_COG",
                "medium",
                "Elevated vertical Center of Gravity",
                (
                    f"Tinggi CoG mencapai {vert_pct:.2f}% dari tinggi interior kontainer "
                    f"(y={cog['y']:.3f}m)."
                ),
                high_items or [str(p["item_id"]) for p in placements],
            )

    # 4. Stacking violations (fragile, max_stack, heavy on light)
    above = _compute_support_graph(placements)
    depth_memo: dict[int, int] = {}

    fragile_affected: set[str] = set()
    max_stack_affected: set[str] = set()
    heavy_on_light_affected: set[str] = set()

    for lower_idx, lower in enumerate(placements):
        upper_indices = above[lower_idx]
        if not upper_indices:
            continue

        lower_item_id = str(lower["item_id"])
        lower_meta = item_lookup.get(lower_item_id, {})
        lower_fragile = bool(lower.get("fragile", lower_meta.get("fragile", False)))
        lower_max_stack = int(
            lower.get("max_stack", lower_meta.get("max_stack", 99))
            if lower.get("max_stack", lower_meta.get("max_stack")) is not None
            else 99
        )
        lower_weight = float(lower.get("weight_kg", lower_meta.get("weight_kg", 0.0)))

        if lower_fragile:
            fragile_affected.add(lower_item_id)
            for u_idx in upper_indices:
                fragile_affected.add(str(placements[u_idx]["item_id"]))

        levels = _max_levels_above(lower_idx, above, depth_memo)
        if levels > lower_max_stack:
            max_stack_affected.add(lower_item_id)
            for u_idx in upper_indices:
                max_stack_affected.add(str(placements[u_idx]["item_id"]))

        if not lower_fragile and lower_weight > 0:
            for u_idx in upper_indices:
                upper = placements[u_idx]
                upper_weight = float(upper.get("weight_kg", 0.0))
                if upper_weight > lower_weight * 1.5:
                    heavy_on_light_affected.add(lower_item_id)
                    heavy_on_light_affected.add(str(upper["item_id"]))

    if fragile_affected:
        add_risk(
            "FRAGILE_STACK_VIOLATION",
            "high",
            "Cargo stacked on fragile items",
            (
                "Ditemukan muatan yang ditumpuk di atas item bertanda fragile: "
                f"{', '.join(sorted(fragile_affected))}."
            ),
            sorted(fragile_affected),
        )

    if max_stack_affected:
        add_risk(
            "MAX_STACK_EXCEEDED",
            "high",
            "Maximum stacking limit exceeded",
            (
                "Tumpukan melebihi batas max_stack yang diizinkan untuk item: "
                f"{', '.join(sorted(max_stack_affected))}."
            ),
            sorted(max_stack_affected),
        )

    if heavy_on_light_affected:
        add_risk(
            "HEAVY_ON_LIGHT_STACK",
            "medium",
            "Heavy cargo placed above lighter cargo",
            (
                "Terdapat item >1.5x lebih berat ditempatkan di atas item lebih ringan: "
                f"{', '.join(sorted(heavy_on_light_affected))}."
            ),
            sorted(heavy_on_light_affected),
        )

    # 5. Category compatibility conflicts (food vs chemical/cleaning)
    food_placements: list[dict[str, Any]] = []
    chemical_placements: list[dict[str, Any]] = []
    for p in placements:
        iid = str(p["item_id"])
        category = str(p.get("category", item_lookup.get(iid, {}).get("category", "general")))
        group = _compatibility_group(category)
        if group == "food":
            food_placements.append(p)
        elif group == "chemical":
            chemical_placements.append(p)

    if food_placements and chemical_placements:
        min_dist = min(
            _box_distance_3d(fp, cp) for fp in food_placements for cp in chemical_placements
        )
        affected_compat = sorted(
            {str(p["item_id"]) for p in food_placements}
            | {str(p["item_id"]) for p in chemical_placements}
        )
        add_risk(
            "COMPATIBILITY_CONFLICT",
            "high",
            "Food and chemical co-loading conflict",
            (
                "Kategori makanan (food) dimuat bersama bahan kimia/pembersih (chemical) "
                f"dengan jarak minimum {min_dist:.3f} m. Pisahkan ke kontainer berbeda."
            ),
            affected_compat,
        )

    # Aggregate global risk & enrich placement copies
    global_risk_level = "low"
    for level in item_risk_levels.values():
        global_risk_level = _max_risk(global_risk_level, level)
    for finding in risk_report:
        global_risk_level = _max_risk(global_risk_level, finding["severity"])

    enriched_placements = [
        {**p, "risk_level": item_risk_levels.get(str(p["item_id"]), "low")}
        for p in placements
    ]

    return {
        "global_risk_level": global_risk_level,
        "item_risk_levels": item_risk_levels,
        "placements": enriched_placements,
        "cog": cog,
        "balance": balance,
        "metrics": {
            "volume_pct": round(volume_pct, 2),
            "weight_kg": round(placed_weight, 2),
            "payload_pct": round(payload_pct, 2),
            "cog": cog,
        },
        "risk_report": risk_report,
    }
