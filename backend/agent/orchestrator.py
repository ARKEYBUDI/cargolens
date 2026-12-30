"""AI Agent Orchestrator untuk CargoLens dengan Gemini tool calling dan fallback deterministik."""

from __future__ import annotations

import json
import os
import sys
import time
from copy import deepcopy
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

try:
    from backend.data.containers import get_container_spec
    from backend.tools.packer import run_3d_packing
    from backend.tools.risk_evaluator import evaluate_risk_and_cog
    from backend.tools.validator import validate_cargo_data
except ModuleNotFoundError:
    from data.containers import get_container_spec
    from tools.packer import run_3d_packing
    from tools.risk_evaluator import evaluate_risk_and_cog
    from tools.validator import validate_cargo_data

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent
_BACKEND_DIR = Path(__file__).resolve().parent.parent


def _load_env_files() -> None:
    """Memuat .env secara eksplisit dari root proyek dan direktori backend/."""
    load_dotenv(_REPO_ROOT / ".env", override=False)
    load_dotenv(_BACKEND_DIR / ".env", override=False)


_load_env_files()

_RISK_TO_BLUEPRINT: dict[str, str] = {
    "low": "safe",
    "medium": "warning",
    "high": "danger",
}

_PLACEHOLDER_KEYS: frozenset[str] = frozenset(
    {
        "",
        "your_gemini_api_key_here",
        "replace_me",
        "changeme",
    }
)

_FALLBACK_MODELS: tuple[str, ...] = ("gemini-3.5-flash-lite", "gemini-3.5-flash")
_GEMINI_TIMEOUT_MS = 30_000
MAX_TURNS = 2

_SYSTEM_INSTRUCTION = (
    "Anda adalah CargoLens Orchestrator, agen optimasi muatan kontainer ISO. "
    "Gunakan tool komposit run_packing_and_risk_check secara efisien (maksimal 2 kali panggilan):\n"
    "1. Panggil run_packing_and_risk_check satu kali dengan container_type dan aturan awal.\n"
    "2. Jika valid=false, segera berhenti tanpa memanggil tool lagi dan jelaskan error validasi "
    "dalam Bahasa Indonesia.\n"
    "3. Jika risk_level='high', unplaced_count > 0, atau terdapat pelanggaran OVER_PAYLOAD/"
    "OVER_VOLUME dan allow_container_upgrade=true serta container_type bukan '40HC', lakukan "
    "self-correction dengan memanggil run_packing_and_risk_check SATU kali lagi menggunakan "
    "container_type='40HC' (atau fragile_on_top=true jika pelanggaran FRAGILE_STACK_VIOLATION/"
    "MAX_STACK_EXCEEDED).\n"
    "4. Jangan pernah mengarang angka koordinat, persentase, atau berat. "
    "Tulis ringkasan rekomendasi akhir dalam Bahasa Indonesia yang ringkas, teknis, "
    "tanpa emoji, dan tekankan bahwa keputusan akhir menunggu persetujuan manusia."
)


def _build_thinking_config(types: Any, model_name: str) -> Any:
    """Menggunakan kontrol thinking tercepat yang kompatibel per generasi model."""
    if model_name.lower().startswith("gemini-2.5"):
        return types.ThinkingConfig(thinking_budget=0)
    return types.ThinkingConfig(thinking_level="minimal")


def _has_usable_gemini_key(api_key: str | None) -> bool:
    if not api_key:
        return False
    normalized = api_key.strip()
    return normalized not in _PLACEHOLDER_KEYS and len(normalized) >= 10


def _sanitize_error_message(message: str, api_key: str | None) -> str:
    cleaned = message.strip()
    if api_key and api_key.strip():
        cleaned = cleaned.replace(api_key.strip(), "[REDACTED]")
    return cleaned


def _build_model_candidates(configured_model: str) -> list[str]:
    candidates: list[str] = []
    for name in (configured_model, *_FALLBACK_MODELS):
        normalized = name.strip()
        if normalized and normalized not in candidates:
            candidates.append(normalized)
    return candidates


def _is_retryable_model_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None)
    status = str(getattr(exc, "status", "") or "").upper()
    text = str(exc).upper()
    return (
        code in (404, 503)
        or status in ("NOT_FOUND", "UNAVAILABLE")
        or "NOT_FOUND" in text
        or "NO LONGER AVAILABLE" in text
        or "UNAVAILABLE" in text
    )


def _map_risk_level(level: str) -> str:
    return _RISK_TO_BLUEPRINT.get(level, "safe")


def _format_placement_public(placement: dict[str, Any]) -> dict[str, Any]:
    return {
        "item_id": str(placement["item_id"]),
        "x": round(float(placement["x"]), 3),
        "y": round(float(placement["y"]), 3),
        "z": round(float(placement["z"]), 3),
        "l": round(float(placement["l"]), 3),
        "w": round(float(placement["w"]), 3),
        "h": round(float(placement["h"]), 3),
        "risk_level": _map_risk_level(str(placement.get("risk_level", "low"))),
    }


def _format_risk_report_public(risk_report: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "code": str(entry.get("code", "RISK_FINDING")),
            "severity": _map_risk_level(str(entry.get("severity", "low"))),
            "title": str(entry.get("title", "Risk finding")),
            "detail": str(entry.get("detail", "")),
            "affected_items": [str(item) for item in entry.get("affected_items", [])],
        }
        for entry in risk_report
    ]


def _score_attempt(attempt: dict[str, Any]) -> tuple[int, int, int, int, float]:
    pack = attempt["pack"]
    risk = attempt["risk"]
    high_count = sum(1 for entry in risk["risk_report"] if entry["severity"] == "high")
    medium_count = sum(1 for entry in risk["risk_report"] if entry["severity"] == "medium")
    long_offset = float(risk["balance"].get("longitudinal_offset_pct", 0.0))
    return (
        int(pack["unplaced_count"]),
        high_count,
        medium_count,
        len(risk["risk_report"]),
        long_offset,
    )


class _OptimizationSession:
    """State per-request untuk orkestrasi tool deterministik dan pencatatan trace."""

    def __init__(
        self,
        container_type: str,
        items: list[dict[str, Any]],
        rules: dict[str, Any] | None,
        allow_container_upgrade: bool,
    ) -> None:
        self.initial_container_type = container_type
        self.items = deepcopy(items)
        self.base_rules = deepcopy(rules) if isinstance(rules, dict) else {}
        self.allow_container_upgrade = allow_container_upgrade

        self.validation: dict[str, Any] | None = None
        self.last_pack: dict[str, Any] | None = None
        self.attempts: list[dict[str, Any]] = []
        self.tried_configs: set[tuple[str, bool, bool]] = set()
        self.trace: list[dict[str, Any]] = []

    def add_trace(self, tool: str, status: str, summary: str) -> None:
        self.trace.append(
            {
                "step": len(self.trace) + 1,
                "tool": tool,
                "status": status,
                "summary": summary,
            }
        )

    def _config_key(self, container_type: str, rules: dict[str, Any]) -> tuple[str, bool, bool]:
        return (
            container_type,
            bool(rules.get("fragile_on_top", False)),
            bool(rules.get("forbid_rotation", False)),
        )

    def call_validate(self, container_type: str | None = None) -> dict[str, Any]:
        target_container = container_type or self.initial_container_type
        result = validate_cargo_data(self.items, target_container)
        self.validation = result
        status = "ok" if result["valid"] else "error"
        self.add_trace("validate_cargo_data", status, str(result["summary"]))
        return {
            "valid": result["valid"],
            "container_type": result["container_type"],
            "error_count": len(result["errors"]),
            "errors": result["errors"],
            "summary": result["summary"],
        }

    def call_pack(
        self,
        container_type: str | None = None,
        rule_overrides: dict[str, Any] | None = None,
        *,
        note_prefix: str = "",
    ) -> dict[str, Any]:
        if self.validation is None:
            self.call_validate(self.initial_container_type)
        assert self.validation is not None
        if not self.validation["valid"]:
            self.add_trace(
                "run_3d_packing",
                "skipped",
                "Packing dilewati karena validasi data kargo gagal.",
            )
            return {"error": "validation_failed", "summary": self.validation["summary"]}

        target_container = container_type or self.initial_container_type
        merged_rules = deepcopy(self.base_rules)
        if isinstance(rule_overrides, dict):
            merged_rules.update(rule_overrides)

        pack_result = run_3d_packing(target_container, self.items, merged_rules)
        self.last_pack = {
            "container_type": target_container,
            "rules": merged_rules,
            "pack": pack_result,
        }
        self.tried_configs.add(self._config_key(target_container, merged_rules))

        status = "ok" if pack_result["unplaced_count"] == 0 else "warning"
        prefix = f"{note_prefix}: " if note_prefix else ""
        summary = (
            f"{prefix}Packing {target_container} menempatkan {pack_result['placed_count']}/"
            f"{pack_result['placed_count'] + pack_result['unplaced_count']} unit "
            f"(vol {pack_result['volume_pct']:.2f}%, berat {pack_result['total_weight_kg']:.2f} kg, "
            f"unplaced {pack_result['unplaced_count']})."
        )
        self.add_trace("run_3d_packing", status, summary)
        return {
            "container_type": target_container,
            "placed_count": pack_result["placed_count"],
            "unplaced_count": pack_result["unplaced_count"],
            "volume_pct": pack_result["volume_pct"],
            "requested_volume_pct": pack_result["requested_volume_pct"],
            "total_weight_kg": pack_result["total_weight_kg"],
            "requested_weight_kg": pack_result["requested_weight_kg"],
            "payload_pct": pack_result["payload_pct"],
            "rules_applied": pack_result["rules_applied"],
        }

    def call_evaluate(self, *, note_prefix: str = "") -> dict[str, Any]:
        if self.validation is None or not self.validation["valid"]:
            self.add_trace(
                "evaluate_risk_and_cog",
                "skipped",
                "Evaluasi risiko dilewati karena validasi data kargo gagal.",
            )
            return {"error": "validation_failed"}
        if self.last_pack is None:
            self.call_pack(self.initial_container_type, self.base_rules)
        assert self.last_pack is not None

        pack_result = self.last_pack["pack"]
        risk_result = evaluate_risk_and_cog(
            pack_result["placements"],
            self.items,
            pack_result["container_spec"],
        )
        attempt = {
            "container_type": self.last_pack["container_type"],
            "rules": deepcopy(self.last_pack["rules"]),
            "pack": pack_result,
            "risk": risk_result,
        }
        self.attempts.append(attempt)

        codes = [entry["code"] for entry in risk_result["risk_report"]]
        global_level = risk_result["global_risk_level"]
        trace_status = "ok" if global_level == "low" else "warning"
        prefix = f"{note_prefix}: " if note_prefix else ""
        summary = (
            f"{prefix}Risiko global '{global_level}' pada {attempt['container_type']} "
            f"(CoG x={risk_result['cog']['x']:.3f}m, y={risk_result['cog']['y']:.3f}m, "
            f"z={risk_result['cog']['z']:.3f}m; "
            f"temuan={codes if codes else 'tidak ada'})."
        )
        self.add_trace("evaluate_risk_and_cog", trace_status, summary)
        return {
            "container_type": attempt["container_type"],
            "global_risk_level": global_level,
            "cog": risk_result["cog"],
            "balance": risk_result["balance"],
            "risk_codes": codes,
            "risk_count": len(codes),
        }

    def call_packing_and_risk_check(
        self,
        container_type: str | None = None,
        rule_overrides: dict[str, Any] | None = None,
        *,
        note_prefix: str = "",
    ) -> dict[str, Any]:
        """Tool komposit: validasi -> packing 3D -> evaluasi risiko dalam satu round-trip LLM."""
        target_container = container_type or self.initial_container_type
        if self.validation is None:
            val = self.call_validate(target_container)
            if not val["valid"]:
                return {
                    "valid": False,
                    "container_type": target_container,
                    "error_count": val["error_count"],
                    "errors": val["errors"],
                    "summary": val["summary"],
                }
        elif not self.validation["valid"]:
            return {
                "valid": False,
                "container_type": target_container,
                "error_count": len(self.validation["errors"]),
                "errors": self.validation["errors"],
                "summary": self.validation["summary"],
            }

        pack_summary = self.call_pack(
            target_container,
            rule_overrides,
            note_prefix=note_prefix,
        )
        risk_summary = self.call_evaluate(note_prefix=note_prefix)
        latest_risk_report = self.attempts[-1]["risk"]["risk_report"]

        # Jangan pernah mengembalikan array placements[] ke LLM; simpan di memori Python lokal.
        return {
            "valid": True,
            "container_type": target_container,
            "placed_count": pack_summary["placed_count"],
            "unplaced_count": pack_summary["unplaced_count"],
            "volume_pct": round(float(pack_summary["volume_pct"]), 2),
            "weight_kg": round(float(pack_summary["total_weight_kg"]), 2),
            "payload_pct": round(float(pack_summary["payload_pct"]), 2),
            "cog": risk_summary["cog"],
            "risk_level": risk_summary["global_risk_level"],
            "violations": [
                {
                    "code": str(r.get("code", "RISK_FINDING")),
                    "severity": str(r.get("severity", "low")),
                    "detail": str(r.get("detail", "")),
                }
                for r in latest_risk_report
            ],
        }

    def run_self_correction_if_needed(self) -> None:
        if not self.attempts or len(self.attempts) >= MAX_TURNS:
            return

        current = min(self.attempts, key=_score_attempt)
        risk_codes = {entry["code"] for entry in current["risk"]["risk_report"]}
        needs_correction = (
            current["risk"]["global_risk_level"] == "high"
            or current["pack"]["unplaced_count"] > 0
            or "OVER_PAYLOAD" in risk_codes
            or "OVER_VOLUME" in risk_codes
        )
        if not needs_correction:
            return

        has_capacity_issue = (
            current["pack"]["unplaced_count"] > 0
            or "OVER_VOLUME" in risk_codes
            or "OVER_PAYLOAD" in risk_codes
        )
        if (
            self.allow_container_upgrade
            and has_capacity_issue
            and current["container_type"] in {"20GP", "40GP"}
        ):
            upgrade_rules = deepcopy(current["rules"])
            key = self._config_key("40HC", upgrade_rules)
            if key not in self.tried_configs:
                self.call_pack(
                    "40HC",
                    upgrade_rules,
                    note_prefix="Self-correction (upgrade kontainer ke 40HC)",
                )
                self.call_evaluate(note_prefix="Self-correction (40HC)")
                if len(self.attempts) >= MAX_TURNS:
                    return
                current = min(self.attempts, key=_score_attempt)
                risk_codes = {entry["code"] for entry in current["risk"]["risk_report"]}

        has_stack_issue = bool(
            {"FRAGILE_STACK_VIOLATION", "MAX_STACK_EXCEEDED"} & risk_codes
        )
        if has_stack_issue and not bool(current["rules"].get("fragile_on_top", False)):
            stack_rules = deepcopy(current["rules"])
            stack_rules["fragile_on_top"] = True
            key = self._config_key(current["container_type"], stack_rules)
            if key not in self.tried_configs:
                self.call_pack(
                    current["container_type"],
                    stack_rules,
                    note_prefix="Self-correction (aktif fragile_on_top)",
                )
                self.call_evaluate(note_prefix="Self-correction (fragile_on_top)")
                if len(self.attempts) >= MAX_TURNS:
                    return
                current = min(self.attempts, key=_score_attempt)
                risk_codes = {entry["code"] for entry in current["risk"]["risk_report"]}

        has_high_cog = any(
            entry["code"] == "COG_IMBALANCE" and entry["severity"] == "high"
            for entry in current["risk"]["risk_report"]
        )
        if has_high_cog and not bool(current["rules"].get("forbid_rotation", False)):
            rot_rules = deepcopy(current["rules"])
            rot_rules["forbid_rotation"] = True
            key = self._config_key(current["container_type"], rot_rules)
            if key not in self.tried_configs:
                self.call_pack(
                    current["container_type"],
                    rot_rules,
                    note_prefix="Self-correction (aktif forbid_rotation)",
                )
                self.call_evaluate(note_prefix="Self-correction (forbid_rotation)")

    def best_attempt(self) -> dict[str, Any]:
        return min(self.attempts, key=_score_attempt)


def _build_validation_failed_response(session: _OptimizationSession) -> dict[str, Any]:
    assert session.validation is not None
    spec = session.validation.get("container_spec") or get_container_spec(
        session.initial_container_type
    )
    risk_report = [
        {
            "code": str(err.get("code", "VALIDATION_ERROR")),
            "severity": "danger",
            "title": f"Validasi gagal: {err.get('item_id') or err.get('field') or 'input'}",
            "detail": str(err.get("message", "Data kargo tidak valid.")),
            "affected_items": [str(err["item_id"])] if err.get("item_id") else [],
        }
        for err in session.validation["errors"]
    ]
    details = "; ".join(str(err.get("message", "")) for err in session.validation["errors"])
    recommendation = (
        f"Optimasi dihentikan pada tahap validasi data. {details} "
        "Perbaiki data item terkait lalu jalankan ulang optimasi."
    )
    return {
        "status": "validation_failed",
        "container_spec": spec,
        "placements": [],
        "metrics": {
            "volume_pct": 0.0,
            "weight_kg": 0.0,
            "payload_pct": 0.0,
            "cog": {"x": 0.0, "y": 0.0, "z": 0.0},
        },
        "risk_report": risk_report,
        "agent_trace": session.trace,
        "recommendation": recommendation,
    }


def _build_deterministic_recommendation(
    best: dict[str, Any],
    initial_container_type: str,
    total_attempts: int,
) -> str:
    pack = best["pack"]
    risk = best["risk"]
    ctype = best["container_type"]
    codes = {entry["code"] for entry in risk["risk_report"]}

    parts: list[str] = [
        f"Rencana penataan pada kontainer {ctype} menempatkan {pack['placed_count']}/"
        f"{pack['placed_count'] + pack['unplaced_count']} unit "
        f"(volume {pack['volume_pct']:.2f}%, berat {pack['total_weight_kg']:.2f} kg / "
        f"{pack['payload_pct']:.2f}% payload)."
    ]
    if total_attempts > 1 and ctype != initial_container_type:
        parts.append(
            f"Agen melakukan self-correction dengan upgrade kontainer dari "
            f"{initial_container_type} ke {ctype} untuk menampung kapasitas muatan."
        )
    elif total_attempts > 1 and best["rules"].get("fragile_on_top"):
        parts.append(
            "Agen melakukan self-correction dengan mengaktifkan aturan fragile_on_top "
            "untuk mengeliminasi pelanggaran tumpukan pada barang rapuh."
        )

    if not risk["risk_report"]:
        parts.append(
            "Tidak ditemukan konflik kapasitas, keseimbangan CoG, tumpukan, maupun kompatibilitas. "
            "Siap untuk ditinjau dan disetujui operator."
        )
    else:
        if "COMPATIBILITY_CONFLICT" in codes:
            parts.append(
                "Terdapat konflik kompatibilitas kategori makanan (food) dan bahan kimia (chemical); "
                "pisahkan ke kontainer berbeda sebelum persetujuan pengiriman."
            )
        if "OVER_PAYLOAD" in codes or "OVER_VOLUME" in codes:
            parts.append(
                "Masih terdapat kelebihan berat atau volume terhadap kapasitas kontainer; "
                "pertimbangkan pembagian muatan (split shipment) atau upgrade kontainer."
            )
        if "COG_IMBALANCE" in codes:
            parts.append(
                f"Distribusi berat tidak seimbang (deviasi longitudinal "
                f"{risk['balance']['longitudinal_offset_pct']:.2f}%, lateral "
                f"{risk['balance']['lateral_offset_pct']:.2f}%); "
                "disarankan redistribusi muatan berat ke tengah atau penambahan dunnage/penyeimbang."
            )
        if "FRAGILE_STACK_VIOLATION" in codes or "MAX_STACK_EXCEEDED" in codes:
            parts.append(
                "Pelanggaran tumpukan pada barang rapuh/max_stack masih terdeteksi; "
                "lakukan peninjauan manual sebelum pemuatan."
            )
        parts.append("Menunggu keputusan Human-in-the-Loop (Approve, Revise, atau Reject).")

    return " ".join(parts)


def _extract_text_from_content(content: Any) -> str:
    parts = getattr(content, "parts", None) or []
    texts: list[str] = []
    for part in parts:
        text_val = getattr(part, "text", None)
        if text_val:
            texts.append(str(text_val))
    return "\n".join(texts).strip()


def _build_gemini_tool_declarations(types: Any) -> Any:
    """Deklarasi eksplisit 1 composite tool agar round-trip LLM maksimal 2 kali."""
    return types.Tool(
        function_declarations=[
            types.FunctionDeclaration(
                name="run_packing_and_risk_check",
                description=(
                    "Menjalankan validasi data kargo, algoritma packing 3D deterministik, "
                    "serta evaluasi Center of Gravity (CoG) dan risiko secara berurutan. "
                    "Mengembalikan ringkasan metrik ringkas tanpa array koordinat 3D."
                ),
                parameters=types.Schema(
                    type=types.Type.OBJECT,
                    properties={
                        "container_type": types.Schema(
                            type=types.Type.STRING,
                            enum=["20GP", "40GP", "40HC"],
                            description="Tipe kontainer ISO target optimasi.",
                        ),
                        "fragile_on_top": types.Schema(
                            type=types.Type.BOOLEAN,
                            description="Jika true, item rapuh ditempatkan di bagian atas.",
                        ),
                        "forbid_rotation": types.Schema(
                            type=types.Type.BOOLEAN,
                            description="Jika true, rotasi horizontal item dilarang.",
                        ),
                    },
                    required=["container_type"],
                ),
            ),
        ]
    )


def _build_compact_summary_for_llm(session: _OptimizationSession) -> dict[str, Any]:
    """Ringkasan metrik tanpa array placements[] untuk sintesis rekomendasi akhir."""
    if session.validation is not None and not session.validation["valid"]:
        return {
            "status": "validation_failed",
            "container_type": session.initial_container_type,
            "errors": session.validation["errors"],
            "summary": session.validation["summary"],
        }
    attempts_summary: list[dict[str, Any]] = []
    for att in session.attempts:
        pack = att["pack"]
        risk = att["risk"]
        attempts_summary.append(
            {
                "container_type": att["container_type"],
                "rules": att["rules"],
                "placed_count": pack["placed_count"],
                "unplaced_count": pack["unplaced_count"],
                "volume_pct": round(float(pack["volume_pct"]), 2),
                "weight_kg": round(float(pack["total_weight_kg"]), 2),
                "payload_pct": round(float(pack["payload_pct"]), 2),
                "risk_level": risk["global_risk_level"],
                "violations": [
                    {
                        "code": str(r.get("code", "RISK_FINDING")),
                        "severity": str(r.get("severity", "low")),
                        "detail": str(r.get("detail", "")),
                    }
                    for r in risk["risk_report"]
                ],
            }
        )
    return {
        "status": "awaiting_human_approval",
        "initial_container_type": session.initial_container_type,
        "attempts": attempts_summary,
    }


def _run_gemini_loop(
    session: _OptimizationSession,
    api_key: str,
    model_name: str,
) -> tuple[str | None, int]:
    """Menjalankan loop function calling Gemini API (maks MAX_TURNS=2 + deduplikasi)."""
    from google import genai
    from google.genai import types

    tool_call_count = 0
    tested_containers: set[str] = set()
    tested_configs: set[tuple[str, bool, bool]] = set()

    client = genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=_GEMINI_TIMEOUT_MS),
    )
    thinking_cfg = _build_thinking_config(types, model_name)
    tool_decl = _build_gemini_tool_declarations(types)
    tool_config_req = types.GenerateContentConfig(
        system_instruction=_SYSTEM_INSTRUCTION,
        temperature=0.2,
        max_output_tokens=300,
        thinking_config=thinking_cfg,
        tools=[tool_decl],
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
    )
    # Panggilan sintesis akhir TANPA deklarasi tools sama sekali
    final_config = types.GenerateContentConfig(
        system_instruction=_SYSTEM_INSTRUCTION,
        temperature=0.2,
        max_output_tokens=300,
        thinking_config=thinking_cfg,
    )

    categories = sorted(
        {str(item.get("category") or "general") for item in session.items if isinstance(item, dict)}
    )
    user_prompt = json.dumps(
        {
            "container_type": session.initial_container_type,
            "items_count": len(session.items),
            "categories": categories,
            "rules": session.base_rules,
            "allow_container_upgrade": session.allow_container_upgrade,
        },
        ensure_ascii=False,
    )

    contents: list[Any] = [user_prompt]
    final_text: str | None = None

    for _turn in range(MAX_TURNS):
        response = client.models.generate_content(
            model=model_name,
            contents=contents,
            config=tool_config_req,
        )
        candidates = getattr(response, "candidates", None) or []
        if not candidates or not getattr(candidates[0], "content", None):
            break

        model_content = candidates[0].content
        contents.append(model_content)

        function_calls = getattr(response, "function_calls", None) or []
        if not function_calls:
            extracted = _extract_text_from_content(model_content)
            if extracted:
                final_text = extracted
            break

        response_parts: list[Any] = []
        stop_loop = False
        for fc in function_calls:
            fn_name = str(fc.name)
            fn_args = dict(fc.args) if getattr(fc, "args", None) else {}
            if fn_name != "run_packing_and_risk_check":
                result_payload: dict[str, Any] = {
                    "note": f"Tool {fn_name} tidak tersedia; langsung buat rekomendasi akhir."
                }
                stop_loop = True
            elif tool_call_count >= MAX_TURNS:
                result_payload = {
                    "note": "Batas maksimum pemanggilan tool tercapai; langsung buat rekomendasi akhir."
                }
                stop_loop = True
            else:
                target_container = str(
                    fn_args.get("container_type") or session.initial_container_type
                )
                fragile_on_top = bool(fn_args.get("fragile_on_top", False))
                forbid_rotation = bool(fn_args.get("forbid_rotation", False))
                cfg_key = (target_container, fragile_on_top, forbid_rotation)
                has_new_rule = fragile_on_top or forbid_rotation

                if target_container in tested_containers and (
                    not has_new_rule or cfg_key in tested_configs
                ):
                    result_payload = {
                        "note": f"Container {target_container} sudah diuji, langsung buat rekomendasi akhir."
                    }
                    stop_loop = True
                else:
                    overrides: dict[str, Any] = {}
                    if fragile_on_top:
                        overrides["fragile_on_top"] = True
                    if forbid_rotation:
                        overrides["forbid_rotation"] = True
                    note_prefix = "Self-correction" if tool_call_count >= 1 else ""
                    try:
                        result_payload = session.call_packing_and_risk_check(
                            target_container,
                            overrides or None,
                            note_prefix=note_prefix,
                        )
                        tested_containers.add(target_container)
                        tested_configs.add(cfg_key)
                        tool_call_count += 1
                        if not result_payload.get("valid", True) or (
                            result_payload.get("risk_level") == "low"
                            and int(result_payload.get("unplaced_count", 0)) == 0
                        ):
                            stop_loop = True
                    except Exception as exc:
                        result_payload = {
                            "error": f"Tool execution error ({type(exc).__name__}): {exc}"
                        }
                        stop_loop = True

            response_parts.append(
                types.Part.from_function_response(
                    name=fn_name,
                    response=result_payload,
                )
            )
            if stop_loop:
                break

        contents.append(types.Content(role="user", parts=response_parts))
        if stop_loop or tool_call_count >= MAX_TURNS:
            break

    # Panggilan akhir untuk ringkasan rekomendasi saja (tanpa deklarasi tools)
    if not final_text:
        summary_prompt = (
            "Seluruh pengujian yang diizinkan telah selesai. "
            "Buat ringkasan rekomendasi akhir singkat dan teknis dalam Bahasa Indonesia "
            "(tanpa emoji, tekankan keputusan akhir menunggu persetujuan manusia) "
            "berdasarkan data ringkas berikut (jangan panggil tool lagi):\n"
            + json.dumps(_build_compact_summary_for_llm(session), ensure_ascii=False)
        )
        final_response = client.models.generate_content(
            model=model_name,
            contents=[summary_prompt],
            config=final_config,
        )
        final_candidates = getattr(final_response, "candidates", None) or []
        if final_candidates and getattr(final_candidates[0], "content", None):
            extracted = _extract_text_from_content(final_candidates[0].content)
            if extracted:
                final_text = extracted

    return final_text, tool_call_count


def run_optimization_agent(
    container_type: str,
    items: list[dict[str, Any]],
    rules: dict[str, Any] | None = None,
    *,
    allow_container_upgrade: bool = True,
) -> dict[str, Any]:
    """Menjalankan orkestrasi optimasi AI Agent dengan fallback deterministik otomatis."""
    started_at = time.perf_counter()
    session = _OptimizationSession(
        container_type=container_type,
        items=items,
        rules=rules,
        allow_container_upgrade=allow_container_upgrade,
    )

    api_key = os.getenv("GEMINI_API_KEY")
    configured_model = (
        os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    )
    llm_recommendation: str | None = None
    used_gemini = False
    active_model: str | None = None
    tool_calls_made = 0

    if _has_usable_gemini_key(api_key):
        clean_key = api_key.strip()  # type: ignore[union-attr]
        last_error: Exception | None = None
        for candidate_model in _build_model_candidates(configured_model):
            try:
                llm_recommendation, tool_calls_made = _run_gemini_loop(
                    session,
                    clean_key,
                    candidate_model,
                )
                used_gemini = True
                active_model = candidate_model
                break
            except Exception as exc:
                last_error = exc
                safe_msg = _sanitize_error_message(str(exc), clean_key)
                print(
                    f"[CargoLens][Gemini Error] model={candidate_model} "
                    f"type={type(exc).__name__} detail={safe_msg}",
                    file=sys.stderr,
                    flush=True,
                )
                if not _is_retryable_model_error(exc):
                    break

        if not used_gemini and last_error is not None:
            raw_err = _sanitize_error_message(str(last_error), clean_key)
            if getattr(last_error, "code", None) == 429 or "RESOURCE_EXHAUSTED" in raw_err.upper():
                trace_summary = (
                    "Kuota Gemini Free Tier (15 req/menit) sementara tercapai; "
                    "beralih otomatis ke kalkulasi deterministik."
                )
            else:
                safe_detail = raw_err[:240]
                trace_summary = (
                    f"Gemini API gagal ({type(last_error).__name__}): {safe_detail} "
                    "Beralih ke fallback deterministik."
                )
            session.add_trace("gemini_orchestrator", "warning", trace_summary)

    if session.validation is None:
        session.call_validate(container_type)
    assert session.validation is not None

    if not session.validation["valid"]:
        if used_gemini and active_model:
            session.add_trace(
                "gemini_agent",
                "ok",
                (
                    f"Gemini API ({active_model}) menghentikan alur setelah validasi gagal "
                    f"({tool_calls_made} pemanggilan tool)."
                ),
            )
        resp = _build_validation_failed_response(session)
        resp["duration_ms"] = int(round((time.perf_counter() - started_at) * 1000))
        return resp

    if not session.attempts:
        session.call_pack(container_type, session.base_rules)
        session.call_evaluate()

    if len(session.attempts) < MAX_TURNS:
        session.run_self_correction_if_needed()

    if used_gemini and active_model:
        if len(session.trace) < 5:
            session.add_trace(
                "gemini_agent",
                "ok",
                (
                    f"Gemini API ({active_model}) menyelesaikan orkestrasi tool calling "
                    f"({tool_calls_made} pemanggilan tool) dan menyusun rekomendasi."
                ),
            )
        else:
            session.trace[-1]["summary"] += (
                f" [Gemini {active_model}, {tool_calls_made} tool call]"
            )

    best = session.best_attempt()
    pack = best["pack"]
    risk = best["risk"]

    if used_gemini and llm_recommendation:
        recommendation = llm_recommendation
    else:
        recommendation = _build_deterministic_recommendation(
            best=best,
            initial_container_type=container_type,
            total_attempts=len(session.attempts),
        )

    return {
        "status": "awaiting_human_approval",
        "container_spec": pack["container_spec"],
        "placements": [_format_placement_public(p) for p in risk["placements"]],
        "metrics": {
            "volume_pct": round(float(pack["volume_pct"]), 2),
            "weight_kg": round(float(pack["total_weight_kg"]), 2),
            "payload_pct": round(float(pack["payload_pct"]), 2),
            "cog": {
                "x": round(float(risk["cog"]["x"]), 3),
                "y": round(float(risk["cog"]["y"]), 3),
                "z": round(float(risk["cog"]["z"]), 3),
            },
        },
        "risk_report": _format_risk_report_public(risk["risk_report"]),
        "agent_trace": session.trace,
        "recommendation": recommendation,
        "duration_ms": int(round((time.perf_counter() - started_at) * 1000)),
    }


_DEFAULT_INTAKE_QUICK_REPLIES: list[str] = [
    "Muat Skenario S01 (Normal)",
    "Uji Skenario S02 (Overload)",
    "Upload File Barang",
    "Bantu Pilihkan Kontainer",
]

_POST_OPTIMIZE_QUICK_REPLIES: list[str] = [
    "Pindahkan barang rapuh ke atas",
    "Ganti ke 40HC",
    "Larang rotasi horizontal",
    "Uji Skenario S05",
]

_CHAT_SYSTEM_INSTRUCTION = (
    "Anda adalah CargoLens Assistant, asisten teknik logistik untuk optimasi kontainer ISO "
    "(20GP, 40GP, 40HC). Jawab dalam Bahasa Indonesia yang singkat, profesional, teknis, "
    "dan TANPA emoji. Jangan mengarang angka kapasitas atau koordinat. "
    "Jika data barang atau skenario belum tersedia, jangan menjalankan optimasi 3D — "
    "tanyakan secara ringkas daftar barang/skenario (S01-S05), pilihan kontainer "
    "(20GP/40GP/40HC), dan prioritas khusus seperti barang rapuh atau pemisahan kategori."
)


def _detect_scenario_id(message: str) -> str | None:
    import re

    upper = message.upper()
    match = re.search(r"\bS0?([1-5])\b", upper)
    if match:
        return f"S0{match.group(1)}"
    match_word = re.search(r"\b(?:SKENARIO|SCENARIO)\s+0?([1-5])\b", upper)
    if match_word:
        return f"S0{match_word.group(1)}"
    return None


def _detect_container_type(message: str) -> str | None:
    import re

    match = re.search(r"\b(20GP|40GP|40HC)\b", message.upper())
    return match.group(1) if match else None


def _is_question(message: str) -> bool:
    lower = message.lower()
    if "?" in lower:
        return True
    question_phrases = (
        "apa beda",
        "bedanya",
        "perbedaan",
        "cocoknya",
        "bagaimana",
        "jelaskan",
        "kenapa",
        "mengapa",
        "berapa",
        "pilihkan",
        "saran",
        "bandingkan",
        "rekomendasi apa",
        "risiko apa",
    )
    return any(phrase in lower for phrase in question_phrases)


def _has_action_intent(message: str) -> bool:
    lower = message.lower()
    action_phrases = (
        "ganti ke",
        "ubah ke",
        "pindahkan",
        "pakai ",
        "gunakan ",
        "upgrade",
        "turunkan ke",
        "revisi",
        "optimasi",
        "optimize",
        "analisis",
        "analisa",
        "jalankan",
        "mulai",
        "proses",
        "tata",
        "larang rotasi",
        "tanpa rotasi",
        "rapuh ke atas",
        "fragile di atas",
        "fragile ke atas",
        "fragile_on_top",
        "forbid_rotation",
    )
    return any(phrase in lower for phrase in action_phrases)


def _detect_rule_overrides(message: str) -> dict[str, Any]:
    lower = message.lower()
    overrides: dict[str, Any] = {}
    if any(
        phrase in lower
        for phrase in ("rapuh ke atas", "fragile di atas", "fragile ke atas", "fragile_on_top", "pindahkan barang rapuh")
    ):
        overrides["fragile_on_top"] = True
    if any(
        phrase in lower
        for phrase in ("larang rotasi", "tanpa rotasi", "jangan diputar", "forbid_rotation", "tanpa putar")
    ):
        overrides["forbid_rotation"] = True
    return overrides


def _has_optimize_trigger(message: str) -> bool:
    lower = message.lower()
    keywords = (
        "optimasi",
        "optimize",
        "analisis",
        "analisa",
        "jalankan",
        "mulai",
        "proses",
        "tata",
        "muat file",
        "sudah saya upload",
        "sudah diunggah",
        "hitung",
        "visualisasi",
    )
    return any(kw in lower for kw in keywords)


def _build_active_plan_summary(active_plan: dict[str, Any]) -> str:
    pid = active_plan.get("plan_id", "-")
    status = active_plan.get("status", "-")
    spec = active_plan.get("container_spec") or {}
    ctype = spec.get("type", "-")
    metrics = active_plan.get("metrics") or {}
    cog = metrics.get("cog") or {}
    risks = active_plan.get("risk_report") or []
    risk_summary = (
        ", ".join(f"{r.get('code')} ({r.get('severity')})" for r in risks)
        if risks
        else "tidak ada"
    )
    return (
        f"Rencana aktif {pid}: status={status}, kontainer={ctype}, "
        f"jumlah_balok={len(active_plan.get('placements') or [])}, "
        f"volume={metrics.get('volume_pct', 0):.2f}%, "
        f"berat={metrics.get('weight_kg', 0):.2f} kg ({metrics.get('payload_pct', 0):.2f}% payload), "
        f"CoG=({cog.get('x', 0):.2f}, {cog.get('y', 0):.2f}, {cog.get('z', 0):.2f}) m, "
        f"temuan_risiko=[{risk_summary}]."
    )


def _build_active_plan_fallback_reply(active_plan: dict[str, Any]) -> str:
    pid = active_plan.get("plan_id", "-")
    spec = active_plan.get("container_spec") or {}
    ctype = spec.get("type", "-")
    metrics = active_plan.get("metrics") or {}
    cog = metrics.get("cog") or {}
    risks = active_plan.get("risk_report") or []
    if not risks:
        return (
            f"Rencana {pid} pada {ctype} saat ini aman tanpa temuan risiko "
            f"(volume {metrics.get('volume_pct', 0):.2f}%, berat {metrics.get('weight_kg', 0):,.0f} kg, "
            f"CoG x={cog.get('x', 0):.2f} y={cog.get('y', 0):.2f} z={cog.get('z', 0):.2f} m)."
        )
    lines = [
        f"Ringkasan risiko rencana {pid} ({ctype}, volume {metrics.get('volume_pct', 0):.2f}%, "
        f"payload {metrics.get('payload_pct', 0):.2f}%):"
    ]
    for r in risks:
        lines.append(f"- {r.get('code')} ({r.get('severity')}): {r.get('detail')}")
    lines.append("Anda dapat meminta revisi lewat chat (mis. ganti kontainer atau pindahkan barang rapuh ke atas).")
    return "\n".join(lines)


def _generate_chat_text(
    message: str,
    history: list[dict[str, Any]],
    fallback_reply: str,
    *,
    extra_context: str = "",
) -> str:
    """Menghasilkan balasan singkat dari Gemini API dengan fallback deterministik."""
    api_key = os.getenv("GEMINI_API_KEY")
    if not _has_usable_gemini_key(api_key):
        return fallback_reply

    configured_model = (
        os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    )
    clean_key = api_key.strip()  # type: ignore[union-attr]
    try:
        from google import genai
        from google.genai import types

        client = genai.Client(
            api_key=clean_key,
            http_options=types.HttpOptions(timeout=_GEMINI_TIMEOUT_MS),
        )
        contents: list[Any] = []
        for entry in history[-8:]:
            role = "model" if entry.get("role") == "assistant" else "user"
            text = str(entry.get("content", "")).strip()
            if text:
                contents.append(
                    types.Content(role=role, parts=[types.Part.from_text(text=text)])
                )
        user_text = f"{extra_context}\n\nPertanyaan pengguna: {message}" if extra_context else message
        contents.append(
            types.Content(role="user", parts=[types.Part.from_text(text=user_text)])
        )

        for candidate_model in _build_model_candidates(configured_model):
            try:
                config = types.GenerateContentConfig(
                    system_instruction=_CHAT_SYSTEM_INSTRUCTION,
                    temperature=0.2,
                    max_output_tokens=360,
                    thinking_config=_build_thinking_config(types, candidate_model),
                )
                response = client.models.generate_content(
                    model=candidate_model,
                    contents=contents,
                    config=config,
                )
                candidates = getattr(response, "candidates", None) or []
                if candidates and getattr(candidates[0], "content", None):
                    text = _extract_text_from_content(candidates[0].content)
                    if text:
                        return text
                break
            except Exception as exc:
                safe_msg = _sanitize_error_message(str(exc), clean_key)
                print(
                    f"[CargoLens][Chat Gemini Error] model={candidate_model} "
                    f"type={type(exc).__name__} detail={safe_msg}",
                    file=sys.stderr,
                    flush=True,
                )
                if not _is_retryable_model_error(exc):
                    break
    except Exception as exc:
        safe_msg = _sanitize_error_message(str(exc), clean_key)
        print(
            f"[CargoLens][Chat Error] type={type(exc).__name__} detail={safe_msg}",
            file=sys.stderr,
            flush=True,
        )
    return fallback_reply


def run_chat_intake_agent(
    *,
    session_id: str,
    message: str,
    history: list[dict[str, Any]] | None,
    current_items: list[dict[str, Any]] | None,
    container_type: str | None,
    active_plan_id: str | None,
    scenarios: list[dict[str, Any]],
    active_plan: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Orkestrasi Chat-First Intake sebelum dan sesudah visualisasi 3D."""
    clean_message = (message or "").strip()
    safe_history = history if isinstance(history, list) else []
    safe_items = current_items if isinstance(current_items, list) else []
    active_container = (
        container_type if container_type in ("20GP", "40GP", "40HC") else "20GP"
    )
    scenario_map = {str(s.get("id")): s for s in scenarios if isinstance(s, dict)}

    # 1. Pembukaan percakapan — jangan panggil run_3d_packing
    if not clean_message or clean_message == "__init__":
        opening_reply = (
            "Selamat datang di CargoLens. Sebelum menyusun simulasi 3D, mohon informasikan:\n"
            "1. Daftar barang atau skenario uji yang ingin dijalankan (S01-S05 atau upload file JSON/CSV).\n"
            "2. Pilihan kontainer target (20GP, 40GP, atau 40HC).\n"
            "3. Prioritas khusus seperti penempatan barang rapuh di atas atau pemisahan kategori."
        )
        return {
            "session_id": session_id,
            "reply": opening_reply,
            "ready_to_visualize": False,
            "quick_replies": list(_DEFAULT_INTAKE_QUICK_REPLIES),
            "selected_scenario_id": None,
            "selected_items": None,
            "container_type": active_container,
            "revision_intent": None,
            "optimization_result": None,
        }

    lower = clean_message.lower()
    scenario_id = _detect_scenario_id(clean_message)
    mentioned_container = _detect_container_type(clean_message)
    rule_overrides = _detect_rule_overrides(clean_message)
    is_question = _is_question(clean_message)
    has_action = _has_action_intent(clean_message)

    # 2. Panduan instan pemilihan kontainer (tidak membakar kuota Gemini & tidak memicu packing)
    if "pilihkan kontainer" in lower:
        iso_guide = (
            "Panduan pemilihan kontainer ISO:\n"
            "- 20GP (5.90 x 2.35 x 2.39 m, 33.13 m3, maks 28,100 kg): cocok untuk kargo padat/berat.\n"
            "- 40GP (12.03 x 2.35 x 2.39 m, 67.58 m3, maks 26,750 kg): cocok untuk volume menengah-besar.\n"
            "- 40HC (12.03 x 2.35 x 2.69 m, 76.20 m3, maks 26,560 kg): cocok untuk kargo tinggi atau ringan bervolume besar.\n"
            "Pilih salah satu skenario (S01-S05) atau unggah file barang agar saya dapat menjalankan analisis 3D."
        )
        return {
            "session_id": session_id,
            "reply": iso_guide,
            "ready_to_visualize": False,
            "quick_replies": list(_DEFAULT_INTAKE_QUICK_REPLIES),
            "selected_scenario_id": None,
            "selected_items": None,
            "container_type": active_container,
            "revision_intent": None,
            "optimization_result": None,
        }

    # 3. Pertanyaan murni (bukan perintah aksi/revisi dan tidak memilih skenario) -> JANGAN jalankan packing
    if is_question and not scenario_id and not (has_action and (rule_overrides or "ganti ke" in lower or "ubah ke" in lower or "pindahkan" in lower)):
        if active_plan is not None:
            extra_ctx = _build_active_plan_summary(active_plan)
            fallback_reply = _build_active_plan_fallback_reply(active_plan)
            quick = list(_POST_OPTIMIZE_QUICK_REPLIES)
        else:
            extra_ctx = (
                "Referensi kontainer ISO: 20GP (5.90x2.35x2.39 m, 33.13 m3, maks 28,100 kg), "
                "40GP (12.03x2.35x2.39 m, 67.58 m3, maks 26,750 kg), "
                "40HC (12.03x2.35x2.69 m, 76.20 m3, maks 26,560 kg)."
            )
            fallback_reply = (
                "Ringkasan perbandingan kontainer ISO:\n"
                "- 20GP: 5.90 x 2.35 x 2.39 m (33.13 m3, maks 28,100 kg).\n"
                "- 40GP: 12.03 x 2.35 x 2.39 m (67.58 m3, maks 26,750 kg).\n"
                "- 40HC: 12.03 x 2.35 x 2.69 m (76.20 m3, maks 26,560 kg).\n"
                "Silakan pilih skenario S01-S05 atau unggah file barang untuk memulai optimasi 3D."
            )
            quick = list(_DEFAULT_INTAKE_QUICK_REPLIES)

        reply = _generate_chat_text(
            clean_message,
            safe_history,
            fallback_reply,
            extra_context=extra_ctx,
        )
        return {
            "session_id": session_id,
            "reply": reply,
            "ready_to_visualize": False,
            "quick_replies": quick,
            "selected_scenario_id": None,
            "selected_items": None,
            "container_type": active_container,
            "revision_intent": None,
            "optimization_result": None,
        }

    # 4. Perintah revisi rencana aktif (hanya jika active_plan benar-benar ada di plans.json)
    if active_plan_id and not scenario_id and (mentioned_container or rule_overrides):
        if active_plan is not None:
            intent: dict[str, Any] = {}
            notes: list[str] = []
            if mentioned_container:
                intent["new_container_type"] = mentioned_container
                notes.append(f"mengganti kontainer ke {mentioned_container}")
            if rule_overrides:
                intent["rule_overrides"] = rule_overrides
                if rule_overrides.get("fragile_on_top"):
                    notes.append("menempatkan barang rapuh di atas (fragile_on_top)")
                if rule_overrides.get("forbid_rotation"):
                    notes.append("melarang rotasi horizontal (forbid_rotation)")
            action_text = " dan ".join(notes)
            return {
                "session_id": session_id,
                "reply": f"Menyiapkan revisi rencana {active_plan_id} dengan {action_text}.",
                "ready_to_visualize": True,
                "quick_replies": list(_POST_OPTIMIZE_QUICK_REPLIES),
                "selected_scenario_id": None,
                "selected_items": None,
                "container_type": mentioned_container or active_container,
                "revision_intent": intent,
                "optimization_result": None,
            }

        # Stale active_plan_id (e.g. plans.json reset) -> recover cleanly using current_items
        if safe_items:
            target_container = mentioned_container or active_container
            result = run_optimization_agent(
                container_type=target_container,
                items=safe_items,
                rules=rule_overrides,
                allow_container_upgrade=(mentioned_container is None),
            )
            return {
                "session_id": session_id,
                "reply": (
                    f"Rencana sebelumnya ({active_plan_id}) tidak lagi tersimpan; "
                    f"rencana baru telah dibuat pada kontainer {result['container_spec']['type']} "
                    f"dengan {len(result['placements'])} unit terpasang."
                ),
                "ready_to_visualize": True,
                "quick_replies": list(_POST_OPTIMIZE_QUICK_REPLIES),
                "selected_scenario_id": None,
                "selected_items": safe_items,
                "container_type": result["container_spec"]["type"],
                "revision_intent": None,
                "optimization_result": result,
            }

    # 5. Pengguna memilih skenario S01-S05 -> jalankan full tool calling pipeline
    if scenario_id and scenario_id in scenario_map:
        scenario = scenario_map[scenario_id]
        target_container = mentioned_container or str(scenario.get("container_type") or active_container)
        merged_rules = deepcopy(scenario.get("rules") or {})
        merged_rules.update(rule_overrides)
        items = deepcopy(scenario.get("items") or [])

        result = run_optimization_agent(
            container_type=target_container,
            items=items,
            rules=merged_rules,
            allow_container_upgrade=(mentioned_container is None),
        )
        if result["status"] == "validation_failed":
            reply = (
                f"Skenario {scenario_id} dihentikan pada tahap validasi data. "
                f"{result['recommendation']} Anda dapat memperbaiki data di panel kiri."
            )
            quick_replies = ["Muat Skenario S01 (Normal)", "Uji Skenario S02 (Overload)", "Upload File Barang"]
        else:
            spec_type = result["container_spec"]["type"]
            count = len(result["placements"])
            vol_pct = result["metrics"]["volume_pct"]
            wt_kg = result["metrics"]["weight_kg"]
            risk_count = len(result["risk_report"])
            reply = (
                f"Skenario {scenario_id} selesai dianalisis pada kontainer {spec_type}. "
                f"Ditempatkan {count} unit (volume {vol_pct:.2f}%, berat {wt_kg:,.0f} kg, "
                f"{risk_count} temuan risiko). Membuka kanvas 3D dan inspektor; "
                "Anda dapat meminta revisi langsung lewat chat ini."
            )
            quick_replies = list(_POST_OPTIMIZE_QUICK_REPLIES)

        return {
            "session_id": session_id,
            "reply": reply,
            "ready_to_visualize": True,
            "quick_replies": quick_replies,
            "selected_scenario_id": scenario_id,
            "selected_items": items,
            "container_type": result["container_spec"]["type"],
            "revision_intent": None,
            "optimization_result": result,
        }

    # 6. Pengguna sudah mengunggah/memuat data barang dan memberi perintah optimasi eksplisit
    if safe_items and (_has_optimize_trigger(clean_message) or (has_action and (mentioned_container or rule_overrides))):
        target_container = mentioned_container or active_container
        result = run_optimization_agent(
            container_type=target_container,
            items=safe_items,
            rules=rule_overrides,
            allow_container_upgrade=(mentioned_container is None),
        )
        if result["status"] == "validation_failed":
            reply = (
                f"Optimasi dihentikan pada tahap validasi data. {result['recommendation']}"
            )
        else:
            spec_type = result["container_spec"]["type"]
            count = len(result["placements"])
            reply = (
                f"Data barang berhasil dianalisis pada kontainer {spec_type} "
                f"({count} unit terpasang, volume {result['metrics']['volume_pct']:.2f}%). "
                "Kanvas 3D telah diperbarui."
            )
        return {
            "session_id": session_id,
            "reply": reply,
            "ready_to_visualize": True,
            "quick_replies": list(_POST_OPTIMIZE_QUICK_REPLIES),
            "selected_scenario_id": None,
            "selected_items": safe_items,
            "container_type": result["container_spec"]["type"],
            "revision_intent": None,
            "optimization_result": result,
        }

    # 7. Konsultasi umum / data belum lengkap -> JANGAN panggil run_3d_packing
    extra_ctx = _build_active_plan_summary(active_plan) if active_plan else ""
    fallback_reply = (
        _build_active_plan_fallback_reply(active_plan)
        if active_plan
        else (
            "Saya belum memiliki daftar barang untuk dioptimasi sehingga packing 3D belum dijalankan. "
            "Silakan pilih salah satu skenario uji (S01-S05) atau unggah file JSON/CSV daftar barang, "
            "lalu sebutkan preferensi kontainer dan aturan tumpukan Anda."
        )
    )
    reply = _generate_chat_text(
        clean_message,
        safe_history,
        fallback_reply,
        extra_context=extra_ctx,
    )
    return {
        "session_id": session_id,
        "reply": reply,
        "ready_to_visualize": False,
        "quick_replies": list(_POST_OPTIMIZE_QUICK_REPLIES if active_plan else _DEFAULT_INTAKE_QUICK_REPLIES),
        "selected_scenario_id": None,
        "selected_items": None,
        "container_type": mentioned_container or active_container,
        "revision_intent": None,
        "optimization_result": None,
    }
