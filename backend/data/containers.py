"""Spesifikasi internal kontainer ISO untuk CargoLens (dengan cache Supabase)."""

from __future__ import annotations

import os
import sys
import time
from typing import Any

CONTAINERS: dict[str, dict[str, Any]] = {
    "20GP": {
        "type": "20GP",
        "name": "20ft General Purpose",
        "length_cm": 589.8,
        "width_cm": 235.0,
        "height_cm": 239.0,
        "length_m": 5.898,
        "width_m": 2.35,
        "height_m": 2.39,
        "volume_m3": round((589.8 * 235.0 * 239.0) / 1_000_000.0, 2),
        "max_payload_kg": 28100.0,
    },
    "40GP": {
        "type": "40GP",
        "name": "40ft General Purpose",
        "length_cm": 1203.2,
        "width_cm": 235.0,
        "height_cm": 239.0,
        "length_m": 12.032,
        "width_m": 2.35,
        "height_m": 2.39,
        "volume_m3": round((1203.2 * 235.0 * 239.0) / 1_000_000.0, 2),
        "max_payload_kg": 26750.0,
    },
    "40HC": {
        "type": "40HC",
        "name": "40ft High Cube",
        "length_cm": 1203.2,
        "width_cm": 235.0,
        "height_cm": 269.5,
        "length_m": 12.032,
        "width_m": 2.35,
        "height_m": 2.695,
        "volume_m3": round((1203.2 * 235.0 * 269.5) / 1_000_000.0, 2),
        "max_payload_kg": 26560.0,
    },
}

VALID_CONTAINER_TYPES: tuple[str, ...] = tuple(CONTAINERS.keys())

_CACHE_TTL_SECONDS = 300.0
_CACHE_ERROR_TTL_SECONDS = 30.0
_cache_specs: dict[str, dict[str, Any]] | None = None
_cache_loaded_at: float = 0.0
_cache_failed_at: float = 0.0


def _load_specs_with_cache() -> dict[str, dict[str, Any]]:
    """Membaca container_specs dari Supabase dengan cache TTL 300 detik dan fallback lokal."""
    global _cache_specs, _cache_loaded_at, _cache_failed_at

    # Check if Supabase credentials are present in env without importing heavy modules unnecessarily
    has_url = bool((os.getenv("SUPABASE_URL") or "").strip())
    has_key = bool(
        (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SECRET_KEY") or "").strip()
    )
    if not (has_url and has_key):
        return CONTAINERS

    now = time.monotonic()
    if _cache_specs is not None and (now - _cache_loaded_at) < _CACHE_TTL_SECONDS:
        return _cache_specs
    if _cache_failed_at > 0.0 and (now - _cache_failed_at) < _CACHE_ERROR_TTL_SECONDS:
        return _cache_specs if _cache_specs is not None else CONTAINERS

    try:
        try:
            from backend.storage import fetch_container_specs_from_supabase
        except ModuleNotFoundError:
            from storage import fetch_container_specs_from_supabase

        remote_specs = fetch_container_specs_from_supabase()
        if remote_specs:
            _cache_specs = remote_specs
            _cache_loaded_at = now
            _cache_failed_at = 0.0
            return remote_specs
    except Exception as exc:
        _cache_failed_at = now
        print(
            f"[CargoLens][Container Cache] Fallback ke spesifikasi lokal ({type(exc).__name__}): {exc}",
            file=sys.stderr,
            flush=True,
        )

    _cache_failed_at = now
    return _cache_specs if _cache_specs is not None else CONTAINERS


def clear_container_specs_cache() -> None:
    """Mengosongkan cache spesifikasi kontainer (berguna untuk pengujian/refresh)."""
    global _cache_specs, _cache_loaded_at, _cache_failed_at
    _cache_specs = None
    _cache_loaded_at = 0.0
    _cache_failed_at = 0.0


def get_container_spec(container_type: str) -> dict[str, Any] | None:
    """Mengembalikan salinan spesifikasi kontainer ISO berdasarkan tipe.

    Mengembalikan ``None`` jika ``container_type`` tidak valid.
    """
    if not isinstance(container_type, str):
        return None
    specs = _load_specs_with_cache()
    spec = specs.get(container_type) or CONTAINERS.get(container_type)
    return dict(spec) if spec is not None else None
