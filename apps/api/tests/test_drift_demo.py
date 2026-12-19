from crosswalk_api import create_app
from fastapi.testclient import TestClient


def test_scenarios_are_listed() -> None:
    with TestClient(create_app()) as client:
        data = client.get("/workbench/drift/scenarios").json()
        ids = {s["id"] for s in data["scenarios"]}
        assert {"rename_paid", "retype_status", "drop_reserve"} <= ids


def test_rename_drift_proposes_the_renamed_field() -> None:
    with TestClient(create_app()) as client:
        data = client.post("/workbench/drift", json={"scenario": "rename_paid"}).json()
        kinds = {(e["kind"], e["path"]) for e in data["events"]}
        assert ("REMOVED_FIELD", "paidAmount") in kinds
        assert ("ADDED_FIELD", "amountPaid") in kinds
        assert data["proposals"]
        proposal = data["proposals"][0]
        assert proposal["replacement_path"] == "amountPaid"
        assert proposal["status"] == "PROPOSED"
        assert 0.0 < proposal["confidence"] <= 1.0
        assert data["before_fingerprint"] != data["after_fingerprint"]


def test_type_change_is_flagged_as_a_value_transform() -> None:
    with TestClient(create_app()) as client:
        data = client.post("/workbench/drift", json={"scenario": "retype_status"}).json()
        assert any(e["kind"] == "TYPE_CHANGED" and e["path"] == "status" for e in data["events"])
        assert data["proposals"]
        assert data["proposals"][0]["replacement_path"] == "status"


def test_removed_field_detected() -> None:
    with TestClient(create_app()) as client:
        data = client.post("/workbench/drift", json={"scenario": "drop_reserve"}).json()
        assert any(
            e["kind"] == "REMOVED_FIELD" and e["path"] == "reserveAmount" for e in data["events"]
        )


def test_unknown_scenario_is_not_found() -> None:
    with TestClient(create_app()) as client:
        assert client.post("/workbench/drift", json={"scenario": "nope"}).status_code == 404
