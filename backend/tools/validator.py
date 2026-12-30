"""Validasi deterministik data kargo dan tipe kontainer untuk CargoLens."""

from __future__ import annotations

import math
from typing import Any

try:
    from backend.data.containers import VALID_CONTAINER_TYPES, get_container_spec
except ModuleNotFoundError:
    from data.containers import VALID_CONTAINER_TYPES, get_container_spec

_DIMENSION_FIELDS: tuple[str, ...] = ("length_cm", "width_cm", "height_cm")


def _make_error(
    code: str,
    message: str,
    *,
    field: str | None = None,
    item_id: str | None = None,
    item_name: str | None = None,
    value: Any = None,
) -> dict[str, Any]:
    return {
        "code": code,
        "field": field,
        "item_id": item_id,
        "item_name": item_name,
        "value": value,
        "message": message,
    }


def _is_valid_positive_number(value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    return math.isfinite(value) and value > 0


def _is_missing(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str) and value.strip() == "":
        return True
    return False


def _format_item_label(item_id: str, item_name: str) -> str:
    if item_id and item_name and item_id != item_name:
        return f"{item_id} ({item_name})"
    return item_id or item_name or "unknown"


def _validate_single_item(index: int, item: Any) -> list[dict[str, Any]]:
    errors: list[dict[str, Any]] = []
    if not isinstance(item, dict):
        errors.append(
            _make_error(
                "INVALID_ITEM_FORMAT",
                f"Item pada indeks {index} harus berupa objek dict.",
                field=f"items[{index}]",
                value=item,
            )
        )
        return errors

    raw_id = item.get("id")
    raw_name = item.get("name")
    item_id = str(raw_id).strip() if raw_id is not None else f"items[{index}]"
    item_name = str(raw_name).strip() if raw_name is not None else item_id
    label = _format_item_label(item_id, item_name)

    for dim_field in _DIMENSION_FIELDS:
        dim_value = item.get(dim_field)
        if _is_missing(dim_value):
            errors.append(
                _make_error(
                    "MISSING_DIMENSION",
                    f"Item {label}: field '{dim_field}' kosong atau null (harus > 0 cm).",
                    field=dim_field,
                    item_id=item_id,
                    item_name=item_name,
                    value=dim_value,
                )
            )
        elif not _is_valid_positive_number(dim_value):
            errors.append(
                _make_error(
                    "INVALID_DIMENSION",
                    f"Item {label}: field '{dim_field}' bernilai {dim_value!r} tidak valid (harus angka > 0 cm).",
                    field=dim_field,
                    item_id=item_id,
                    item_name=item_name,
                    value=dim_value,
                )
            )

    weight_value = item.get("weight_kg")
    if _is_missing(weight_value):
        errors.append(
            _make_error(
                "MISSING_WEIGHT",
                f"Item {label}: field 'weight_kg' kosong atau null (harus > 0 kg).",
                field="weight_kg",
                item_id=item_id,
                item_name=item_name,
                value=weight_value,
            )
        )
    elif not _is_valid_positive_number(weight_value):
        errors.append(
            _make_error(
                "INVALID_WEIGHT",
                f"Item {label}: field 'weight_kg' bernilai {weight_value!r} tidak valid (harus angka > 0 kg).",
                field="weight_kg",
                item_id=item_id,
                item_name=item_name,
                value=weight_value,
            )
        )

    qty_value = item.get("qty")
    if _is_missing(qty_value) or isinstance(qty_value, bool) or not isinstance(qty_value, int) or qty_value <= 0:
        errors.append(
            _make_error(
                "INVALID_QTY",
                f"Item {label}: field 'qty' bernilai {qty_value!r} tidak valid (harus bilangan bulat > 0).",
                field="qty",
                item_id=item_id,
                item_name=item_name,
                value=qty_value,
            )
        )

    if "max_stack" in item and item.get("max_stack") is not None:
        max_stack = item.get("max_stack")
        if isinstance(max_stack, bool) or not isinstance(max_stack, int) or max_stack < 0:
            errors.append(
                _make_error(
                    "INVALID_MAX_STACK",
                    f"Item {label}: field 'max_stack' bernilai {max_stack!r} tidak valid (harus bilangan bulat >= 0).",
                    field="max_stack",
                    item_id=item_id,
                    item_name=item_name,
                    value=max_stack,
                )
            )

    return errors


def validate_cargo_data(items: Any, container_type: Any) -> dict[str, Any]:
    """Memvalidasi tipe kontainer ISO dan kelengkapan data seluruh item kargo."""
    errors: list[dict[str, Any]] = []
    container_spec = get_container_spec(container_type) if isinstance(container_type, str) else None

    if container_spec is None:
        valid_list = ", ".join(VALID_CONTAINER_TYPES)
        errors.append(
            _make_error(
                "INVALID_CONTAINER_TYPE",
                f"Tipe kontainer {container_type!r} tidak valid. Pilihan valid: {valid_list}.",
                field="container_type",
                value=container_type,
            )
        )

    if not isinstance(items, list):
        errors.append(
            _make_error(
                "INVALID_ITEMS",
                "Daftar 'items' harus berupa list.",
                field="items",
                value=items,
            )
        )
    elif len(items) == 0:
        errors.append(
            _make_error(
                "EMPTY_ITEMS",
                "Daftar 'items' tidak boleh kosong.",
                field="items",
                value=items,
            )
        )
    else:
        for index, item in enumerate(items):
            errors.extend(_validate_single_item(index, item))

    is_valid = len(errors) == 0
    if is_valid:
        summary = (
            f"Seluruh {len(items)} jenis item valid untuk kontainer {container_type}."
        )
    else:
        summary = f"Validasi gagal dengan {len(errors)} temuan error."

    return {
        "valid": is_valid,
        "container_type": container_type,
        "container_spec": container_spec,
        "errors": errors,
        "summary": summary,
    }
