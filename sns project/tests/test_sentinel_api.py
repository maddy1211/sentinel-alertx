"""Automated tests for SENTINEL X engines, HITL approval gate, and REST endpoints."""

from __future__ import annotations

from pathlib import Path

import pytest

from app import create_app
from backend.config import Settings


@pytest.fixture()
def client(tmp_path: Path):
    settings = Settings(
        port=8080,
        host="127.0.0.1",
        debug=False,
        gemini_api_key=None,
        gemini_model="gemini-2.5-flash",
        firebase_credentials_path=None,
        data_dir=tmp_path,
        history_limit=120,
    )
    flask_app = create_app(custom_settings=settings)
    flask_app.config["TESTING"] = True
    with flask_app.test_client() as test_client:
        yield test_client


def test_serves_frontend_and_health(client):
    home = client.get("/")
    assert home.status_code == 200
    assert b"SENTINEL" in home.data

    health = client.get("/api/health")
    assert health.status_code == 200
    data = health.get_json()
    assert data["status"] == "ok"
    assert data["storage"]["mode"] == "local_json"
    assert data["gemini"]["enabled"] is False
    assert data["simulated_telemetry"] is True


def test_input_validation_on_fault_injection(client):
    bad_fault = client.post("/api/inject-fault", json={"fault_type": "rm_rf_root", "enabled": True})
    assert bad_fault.status_code == 400

    bad_enabled = client.post("/api/inject-fault", json={"fault_type": "memory_leak", "enabled": "yes"})
    assert bad_enabled.status_code == 400


def test_silent_memory_leak_detection_prediction_rca_and_hitl_gate(client):
    # Inject silent memory leak and advance 8 ticks
    inj = client.post("/api/inject-fault", json={"fault_type": "memory_leak", "enabled": True})
    assert inj.status_code == 200
    for _ in range(8):
        client.get("/api/telemetry?tick=true&limit=45")

    pred_resp = client.get("/api/predict")
    assert pred_resp.status_code == 200
    pred_data = pred_resp.get_json()
    anomaly_types = {a["anomaly_type"] for a in pred_data["detection"]["anomalies"]}
    assert "SILENT_MEMORY_CREEP" in anomaly_types
    assert pred_data["prediction"]["risk_score"] >= 30
    assert pred_data["prediction"]["time_to_failure_minutes"] is not None

    # Grounded RCA fallback
    rca_resp = client.post("/api/analyze-rca", json={})
    assert rca_resp.status_code == 200
    rca_data = rca_resp.get_json()
    assert rca_data["rca"]["source"] == "deterministic-fallback"
    assert rca_data["rca"]["confidence_score"] >= 60
    assert len(rca_data["memory_matches"]) >= 1

    # Digital-twin simulation
    sim_resp = client.post("/api/simulate-recovery", json={})
    assert sim_resp.status_code == 200
    sim = sim_resp.get_json()
    assert sim["requires_human_approval"] is True
    assert len(sim["strategies"]) == 4
    sim_id = sim["simulation_id"]
    rec_strategy = sim["recommended_strategy_id"]

    # HITL Gate MUST block when operator_confirmed is False
    blocked = client.post(
        "/api/approve-recovery",
        json={
            "simulation_id": sim_id,
            "strategy_id": rec_strategy,
            "operator_confirmed": False,
            "operator_name": "Test Operator",
        },
    )
    assert blocked.status_code == 403
    assert blocked.get_json()["gate_blocked"] is True

    # Confirm faults are still active after blocked attempt
    still_active = client.get("/api/telemetry?tick=false").get_json()
    assert "memory_leak" in still_active["telemetry"]["active_faults"]

    # HITL Gate allows execution when operator_confirmed is True
    approved = client.post(
        "/api/approve-recovery",
        json={
            "simulation_id": sim_id,
            "strategy_id": rec_strategy,
            "operator_confirmed": True,
            "operator_name": "Alex Rivera",
            "notes": "Verified twin recovery benchmark.",
        },
    )
    assert approved.status_code == 200
    res = approved.get_json()
    assert res["status"] == "APPROVED_AND_RECOVERED"
    assert res["telemetry"]["active_faults"] == []
    assert res["telemetry"]["server_status"] == "HEALTHY"
    assert res["analytics"]["total_resolved_incidents"] >= 5


def test_memory_and_analytics_endpoints(client):
    mem = client.get("/api/memory")
    assert mem.status_code == 200
    mem_data = mem.get_json()
    assert mem_data["total_entries"] >= 4

    ana = client.get("/api/analytics")
    assert ana.status_code == 200
    ana_data = ana.get_json()
    assert ana_data["mttr_seconds"] > 0
    assert len(ana_data["before_after_series"]) >= 4
