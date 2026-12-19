"""Deterministic schema-drift demonstration over the mock-API fixtures.

This surfaces the real `crosswalk_drift` detector and `crosswalk_repair` proposal
workflow. Nothing calls a live API: a fixed "before" schema (a mock API's claim
item) is compared against a deterministically mutated "after" schema, and each
breaking change is turned into a reviewable, human-approved repair proposal.
"""

from __future__ import annotations

import json
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any

from crosswalk_repair import RepairProposal, propose_replacement
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from crosswalk_drift import DriftEvent, DriftKind, detect_drift, schema_fingerprint

router = APIRouter(prefix="/workbench/drift")

# The drift scenarios below reference the easy API's field names, where the change
# is obvious and readable. Drift detection itself is schema-agnostic.
_DIFFICULTY = "easy"
_ITEM_SCHEMA = "EasyClaim"


class DriftScenario(BaseModel):
    """A named, deterministic schema change an engineer might wake up to."""

    id: str
    title: str
    summary: str


# Each scenario mutates the claim item's `properties` block in a realistic way.
# The functions are pure and deterministic so the demo is reproducible.
def _rename(props: dict[str, Any], old: str, new: str) -> dict[str, Any]:
    changed = dict(props)
    if old in changed:
        changed[new] = changed.pop(old)
    return changed


def _retype(props: dict[str, Any], key: str, new_type: str) -> dict[str, Any]:
    changed = dict(props)
    if key in changed:
        field = dict(changed[key])
        field["type"] = new_type
        changed[key] = field
    return changed


def _drop(props: dict[str, Any], key: str) -> dict[str, Any]:
    changed = dict(props)
    changed.pop(key, None)
    return changed


SCENARIOS: dict[str, DriftScenario] = {
    "rename_paid": DriftScenario(
        id="rename_paid",
        title="Partner renames paidAmount → amountPaid",
        summary="A field your adapter depends on was renamed. The adapter would "
        "start dropping the paid amount silently.",
    ),
    "retype_status": DriftScenario(
        id="retype_status",
        title="status changes from string to integer code",
        summary="The partner replaced the textual status with a numeric code, "
        "breaking the type your adapter expected.",
    ),
    "drop_reserve": DriftScenario(
        id="drop_reserve",
        title="reserveAmount removed from the response",
        summary="A mapped field disappeared entirely. Any required canonical "
        "target that depended on it now has no source.",
    ),
}


def _apply_scenario(props: dict[str, Any], scenario_id: str) -> dict[str, Any]:
    if scenario_id == "rename_paid":
        return _rename(props, "paidAmount", "amountPaid")
    if scenario_id == "retype_status":
        return _retype(props, "status", "integer")
    if scenario_id == "drop_reserve":
        return _drop(props, "reserveAmount")
    raise HTTPException(404, "Unknown drift scenario.")


def _item_properties() -> dict[str, Any]:
    root = Path(__file__).resolve().parents[4]
    spec = json.loads((root / f"fixtures/schemas/{_DIFFICULTY}/openapi.json").read_text())
    schemas = spec.get("components", {}).get("schemas", {})
    if _ITEM_SCHEMA in schemas and schemas[_ITEM_SCHEMA].get("properties"):
        return dict(schemas[_ITEM_SCHEMA]["properties"])
    raise HTTPException(404, "No claim item schema found.")


def _best_replacement(removed: str, after_props: dict[str, Any]) -> tuple[str | None, float]:
    """Deterministically rank surviving fields by name similarity to the lost field.

    Name similarity is explicit, explainable support — not a calibrated probability.
    """
    best: tuple[str | None, float] = (None, 0.0)
    for name in after_props:
        ratio = SequenceMatcher(None, removed.lower(), name.lower()).ratio()
        if ratio > best[1]:
            best = (name, ratio)
    return best


class DriftRequest(BaseModel):
    scenario: str


def _proposal_for(event: DriftEvent, after_props: dict[str, Any]) -> dict[str, Any] | None:
    """Turn a breaking drift event into a reviewable repair proposal, if one is safe."""
    if event.kind is DriftKind.REMOVED_FIELD:
        name, score = _best_replacement(event.path, after_props)
        if name is None or score < 0.4:
            return None
        proposal: RepairProposal = propose_replacement(event, name, round(score, 2))
        return {
            **proposal.model_dump(mode="json"),
            "explanation": f"'{event.path}' disappeared. The closest surviving field is "
            f"'{name}' ({int(score * 100)}% name similarity). A human must approve before "
            f"the adapter is updated.",
        }
    if event.kind is DriftKind.TYPE_CHANGED:
        return {
            "drift": event.model_dump(mode="json"),
            "replacement_path": event.path,
            "confidence": 0.0,
            "status": "PROPOSED",
            "explanation": f"'{event.path}' changed type from {event.before} to {event.after}. "
            f"The field still exists, so the fix is a value transform (for example an "
            f"enum-code translation), which a human must choose and approve.",
        }
    return None


@router.get("/scenarios")
def scenarios() -> dict[str, object]:
    return {"scenarios": [s.model_dump() for s in SCENARIOS.values()]}


@router.post("")
def run_drift(request: DriftRequest) -> dict[str, object]:
    if request.scenario not in SCENARIOS:
        raise HTTPException(404, "Unknown drift scenario.")
    before_props = _item_properties()
    after_props = _apply_scenario(before_props, request.scenario)
    before = {"properties": before_props}
    after = {"properties": after_props}
    events = detect_drift(before, after)
    proposals = [
        proposal
        for event in events
        if (proposal := _proposal_for(event, after_props)) is not None
    ]
    return {
        "scenario": SCENARIOS[request.scenario].model_dump(),
        "before_fingerprint": schema_fingerprint(before),
        "after_fingerprint": schema_fingerprint(after),
        "events": [event.model_dump(mode="json") for event in events],
        "proposals": proposals,
    }
