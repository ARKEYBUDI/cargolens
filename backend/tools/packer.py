"""Mesin packing 3D deterministik (First Fit Decreasing + Extreme Points)."""

from __future__ import annotations

from typing import Any

try:
    from backend.data.containers import VALID_CONTAINER_TYPES, get_container_spec
except ModuleNotFoundError:
    from data.containers import VALID_CONTAINER_TYPES, get_container_spec

EPS = 1e-6
MIN_SUPPORT_RATIO = 0.70


def _cm_to_m(value_cm: float) -> float:
    return float(value_cm) / 100.0


def _boxes_overlap(
    ax: float,
    ay: float,
    az: float,
    al: float,
    aw: float,
    ah: float,
    bx: float,
    by: float,
    bz: float,
    bl: float,
    bw: float,
    bh: float,
) -> bool:
    return (
        ax < bx + bl - EPS
        and ax + al > bx + EPS
        and ay < by + bh - EPS
        and ay + ah > by + EPS
        and az < bz + bw - EPS
        and az + aw > bz + EPS
    )


def _overlap_length(a_min: float, a_max: float, b_min: float, b_max: float) -> float:
    return max(0.0, min(a_max, b_max) - max(a_min, b_min))


def _normalize_locked_zones(
    raw_locked_zone: Any,
    container_l: float,
    container_w: float,
    container_h: float,
) -> list[tuple[float, float, float, float, float, float]]:
    if not raw_locked_zone:
        return []

    raw_list = raw_locked_zone if isinstance(raw_locked_zone, list) else [raw_locked_zone]
    zones: list[tuple[float, float, float, float, float, float]] = []

    for zone in raw_list:
        if not isinstance(zone, dict):
            continue
        if "x_min" in zone or "x_max" in zone:
            x_min = float(zone.get("x_min", 0.0))
            x_max = float(zone.get("x_max", container_l))
            y_min = float(zone.get("y_min", 0.0))
            y_max = float(zone.get("y_max", container_h))
            z_min = float(zone.get("z_min", 0.0))
            z_max = float(zone.get("z_max", container_w))
            zones.append(
                (
                    x_min,
                    y_min,
                    z_min,
                    max(0.0, x_max - x_min),
                    max(0.0, z_max - z_min),
                    max(0.0, y_max - y_min),
                )
            )
        elif {"x", "y", "z", "l", "w", "h"}.issubset(zone.keys()):
            zones.append(
                (
                    float(zone["x"]),
                    float(zone["y"]),
                    float(zone["z"]),
                    float(zone["l"]),
                    float(zone["w"]),
                    float(zone["h"]),
                )
            )

    return zones


def _expand_units(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    units: list[dict[str, Any]] = []
    for item in items:
        qty = int(item["qty"])
        l_m = _cm_to_m(item["length_cm"])
        w_m = _cm_to_m(item["width_cm"])
        h_m = _cm_to_m(item["height_cm"])
        weight_kg = float(item["weight_kg"])
        volume_m3 = l_m * w_m * h_m
        footprint_m2 = l_m * w_m
        item_id = str(item["id"])
        name = str(item.get("name", item_id))
        category = str(item.get("category", "general"))
        fragile = bool(item.get("fragile", False))
        max_stack = int(item["max_stack"]) if item.get("max_stack") is not None else 99

        for unit_index in range(qty):
            units.append(
                {
                    "item_id": item_id,
                    "unit_index": unit_index,
                    "name": name,
                    "l": l_m,
                    "w": w_m,
                    "h": h_m,
                    "weight_kg": weight_kg,
                    "volume_m3": volume_m3,
                    "footprint_m2": footprint_m2,
                    "category": category,
                    "fragile": fragile,
                    "max_stack": max_stack,
                }
            )
    return units


def _has_valid_support(
    x: float,
    y: float,
    z: float,
    l: float,
    w: float,
    placed: list[dict[str, Any]],
    *,
    fragile_on_top: bool,
) -> bool:
    if y <= EPS:
        return True

    base_area = l * w
    supported_area = 0.0

    for p in placed:
        top_y = p["y"] + p["h"]
        if abs(top_y - y) > EPS:
            continue
        dx = _overlap_length(x, x + l, p["x"], p["x"] + p["l"])
        dz = _overlap_length(z, z + w, p["z"], p["z"] + p["w"])
        area = dx * dz
        if area <= EPS:
            continue
        if fragile_on_top and p["fragile"]:
            return False
        supported_area += area

    return supported_area + EPS >= MIN_SUPPORT_RATIO * base_area


def _is_placement_valid(
    x: float,
    y: float,
    z: float,
    l: float,
    w: float,
    h: float,
    container_l: float,
    container_w: float,
    container_h: float,
    placed: list[dict[str, Any]],
    locked_zones: list[tuple[float, float, float, float, float, float]],
    *,
    fragile_on_top: bool,
) -> bool:
    if x < -EPS or y < -EPS or z < -EPS:
        return False
    if x + l > container_l + EPS or y + h > container_h + EPS or z + w > container_w + EPS:
        return False

    for zx, zy, zz, zl, zw, zh in locked_zones:
        if _boxes_overlap(x, y, z, l, w, h, zx, zy, zz, zl, zw, zh):
            return False

    for p in placed:
        if _boxes_overlap(x, y, z, l, w, h, p["x"], p["y"], p["z"], p["l"], p["w"], p["h"]):
            return False

    return _has_valid_support(x, y, z, l, w, placed, fragile_on_top=fragile_on_top)


def _round_point(point: tuple[float, float, float]) -> tuple[float, float, float]:
    return (round(point[0], 6), round(point[1], 6), round(point[2], 6))


def run_3d_packing(
    container_type: str,
    items: list[dict[str, Any]],
    rules: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Menjalankan penataan 3D First Fit Decreasing (FFD) berbasis extreme points."""
    container_spec = get_container_spec(container_type)
    if container_spec is None:
        valid_list = ", ".join(VALID_CONTAINER_TYPES)
        raise ValueError(
            f"Tipe kontainer {container_type!r} tidak valid. Pilihan valid: {valid_list}."
        )

    effective_rules = dict(rules) if isinstance(rules, dict) else {}
    forbid_rotation = bool(effective_rules.get("forbid_rotation", False))
    fragile_on_top = bool(effective_rules.get("fragile_on_top", False))

    container_l = float(container_spec["length_m"])
    container_w = float(container_spec["width_m"])
    container_h = float(container_spec["height_m"])
    container_vol = float(container_spec["volume_m3"])
    max_payload = float(container_spec["max_payload_kg"])

    locked_zones = _normalize_locked_zones(
        effective_rules.get("locked_zone"),
        container_l,
        container_w,
        container_h,
    )

    units = _expand_units(items)
    if fragile_on_top:
        units.sort(
            key=lambda u: (
                u["fragile"],
                -u["weight_kg"],
                -u["volume_m3"],
                -u["footprint_m2"],
                u["item_id"],
                u["unit_index"],
            )
        )
    else:
        units.sort(
            key=lambda u: (
                -u["weight_kg"],
                -u["volume_m3"],
                -u["footprint_m2"],
                u["item_id"],
                u["unit_index"],
            )
        )

    requested_volume_m3 = sum(u["volume_m3"] for u in units)
    requested_weight_kg = sum(u["weight_kg"] for u in units)

    placed_raw: list[dict[str, Any]] = []
    unplaced: list[dict[str, Any]] = []
    extreme_points: list[tuple[float, float, float]] = [(0.0, 0.0, 0.0)]
    seen_points: set[tuple[float, float, float]] = {(0.0, 0.0, 0.0)}
    for zx, zy, zz, zl, zw, zh in locked_zones:
        for cand in (
            (zx + zl, zy, zz),
            (zx, zy, zz + zw),
            (zx, zy + zh, zz),
            (zx + zl, 0.0, zz),
            (zx, 0.0, zz + zw),
        ):
            rcand = _round_point(cand)
            if (
                rcand not in seen_points
                and 0.0 - EPS <= rcand[0] <= container_l + EPS
                and 0.0 - EPS <= rcand[1] <= container_h + EPS
                and 0.0 - EPS <= rcand[2] <= container_w + EPS
            ):
                seen_points.add(rcand)
                extreme_points.append(rcand)

    for unit in units:
        orientations: list[tuple[float, float, float, bool]] = [
            (unit["l"], unit["w"], unit["h"], False)
        ]
        if not forbid_rotation and abs(unit["l"] - unit["w"]) > EPS:
            orientations.append((unit["w"], unit["l"], unit["h"], True))

        extreme_points.sort(key=lambda pt: (pt[1], pt[0], pt[2]))

        chosen: tuple[float, float, float, float, float, float, bool] | None = None
        for cx, cy, cz in extreme_points:
            for ol, ow, oh, rotated in orientations:
                if _is_placement_valid(
                    cx,
                    cy,
                    cz,
                    ol,
                    ow,
                    oh,
                    container_l,
                    container_w,
                    container_h,
                    placed_raw,
                    locked_zones,
                    fragile_on_top=fragile_on_top,
                ):
                    chosen = (cx, cy, cz, ol, ow, oh, rotated)
                    break
            if chosen is not None:
                break

        if chosen is None:
            reason = (
                "No valid non-overlapping space honoring fragile_on_top / locked_zone rules"
                if (fragile_on_top or locked_zones)
                else "Insufficient interior space in container"
            )
            unplaced.append(
                {
                    "item_id": unit["item_id"],
                    "unit_index": unit["unit_index"],
                    "name": unit["name"],
                    "length_cm": round(unit["l"] * 100.0, 2),
                    "width_cm": round(unit["w"] * 100.0, 2),
                    "height_cm": round(unit["h"] * 100.0, 2),
                    "weight_kg": round(unit["weight_kg"], 2),
                    "reason": reason,
                }
            )
            continue

        px, py, pz, pl, pw, ph, rotated = chosen
        placed_raw.append(
            {
                "item_id": unit["item_id"],
                "unit_index": unit["unit_index"],
                "name": unit["name"],
                "x": px,
                "y": py,
                "z": pz,
                "l": pl,
                "w": pw,
                "h": ph,
                "weight_kg": unit["weight_kg"],
                "category": unit["category"],
                "fragile": unit["fragile"],
                "max_stack": unit["max_stack"],
                "rotated": rotated,
                "risk_level": "low",
            }
        )

        new_candidates = (
            (px + pl, py, pz),
            (px, py, pz + pw),
            (px, py + ph, pz),
            (px + pl, 0.0, pz),
            (px, 0.0, pz + pw),
        )
        for cand in new_candidates:
            rcand = _round_point(cand)
            if (
                rcand not in seen_points
                and rcand[0] <= container_l + EPS
                and rcand[1] <= container_h + EPS
                and rcand[2] <= container_w + EPS
            ):
                seen_points.add(rcand)
                extreme_points.append(rcand)

    placements: list[dict[str, Any]] = [
        {
            "item_id": p["item_id"],
            "unit_index": p["unit_index"],
            "name": p["name"],
            "x": round(p["x"], 3),
            "y": round(p["y"], 3),
            "z": round(p["z"], 3),
            "l": round(p["l"], 3),
            "w": round(p["w"], 3),
            "h": round(p["h"], 3),
            "weight_kg": round(p["weight_kg"], 2),
            "category": p["category"],
            "fragile": p["fragile"],
            "max_stack": p["max_stack"],
            "rotated": p["rotated"],
            "risk_level": p["risk_level"],
        }
        for p in placed_raw
    ]

    total_volume_m3 = sum(p["l"] * p["w"] * p["h"] for p in placed_raw)
    total_weight_kg = sum(p["weight_kg"] for p in placed_raw)

    return {
        "container_spec": container_spec,
        "placements": placements,
        "unplaced": unplaced,
        "total_volume_m3": round(total_volume_m3, 2),
        "requested_volume_m3": round(requested_volume_m3, 2),
        "volume_pct": round((total_volume_m3 / container_vol) * 100.0, 2) if container_vol > 0 else 0.0,
        "requested_volume_pct": round((requested_volume_m3 / container_vol) * 100.0, 2) if container_vol > 0 else 0.0,
        "total_weight_kg": round(total_weight_kg, 2),
        "requested_weight_kg": round(requested_weight_kg, 2),
        "payload_pct": round((total_weight_kg / max_payload) * 100.0, 2) if max_payload > 0 else 0.0,
        "requested_payload_pct": round((requested_weight_kg / max_payload) * 100.0, 2) if max_payload > 0 else 0.0,
        "placed_count": len(placements),
        "unplaced_count": len(unplaced),
        "rules_applied": {
            "forbid_rotation": forbid_rotation,
            "fragile_on_top": fragile_on_top,
            "locked_zone_count": len(locked_zones),
        },
    }
