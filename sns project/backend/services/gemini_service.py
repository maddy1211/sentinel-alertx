"""Google GenAI (gemini-2.5-flash) Root Cause Analysis service with structured JSON outputs."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field


class RcaOutputSchema(BaseModel):
    """Structured JSON schema enforced on Gemini 2.5 Flash RCA diagnostics."""

    incident_title: str = Field(description="Concise technical incident title grounded in observed metrics.")
    root_cause_summary: str = Field(description="Plain-English explanation of the root cause strictly derived from the telemetry context.")
    primary_component: str = Field(description="Primary affected service or node_id from the telemetry context.")
    severity: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    evidence_chain: list[str] = Field(description="Ordered list of telemetry observations & Z-score drifts supporting this diagnosis.")
    contributing_factors: list[str] = Field(description="Secondary cascading factors observed in the metrics.")
    recommended_remediation: str = Field(description="Actionable safe remediation plan for operator review.")
    recommended_strategy_id: Literal[
        "graceful_pod_restart",
        "horizontal_autoscale_drain",
        "connection_pool_cache_reset",
        "circuit_breaker_throttle",
    ]
    confidence_score: int = Field(ge=0, le=100, description="Diagnostic confidence score from 0 to 100.")


class GeminiService:
    """Performs grounded AI Root Cause Analysis using gemini-2.5-flash with deterministic fallback."""

    def __init__(self, api_key: str | None, model_name: str = "gemini-2.5-flash") -> None:
        self._api_key = api_key.strip() if api_key else ""
        self._model_name = model_name
        self._client = None
        self._enabled = False

        if self._is_valid_key(self._api_key):
            try:
                from google import genai

                self._client = genai.Client(api_key=self._api_key)
                self._enabled = True
            except Exception:
                self._client = None
                self._enabled = False

    @staticmethod
    def _is_valid_key(key: str) -> bool:
        if not key:
            return False
        low = key.lower()
        return not low.startswith("your_") and low != "changeme"

    def get_status(self) -> dict[str, Any]:
        return {
            "enabled": self._enabled,
            "model": self._model_name if self._enabled else "deterministic-fallback",
            "mode": "live_gemini" if self._enabled else "fallback_grounded",
        }

    def analyze_rca(
        self,
        telemetry: dict[str, Any],
        detection: dict[str, Any],
        prediction: dict[str, Any],
        memory_matches: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Generate structured RCA strictly grounded in current telemetry, anomalies, and predictions."""
        rca_id = f"RCA-{uuid.uuid4().hex[:8].upper()}"
        context_payload = {
            "telemetry_snapshot": {
                "tick": telemetry["tick"],
                "cpu_percent": telemetry["cpu_percent"],
                "memory_percent": telemetry["memory_percent"],
                "network_latency_ms": telemetry["network_latency_ms"],
                "error_rate_percent": telemetry["error_rate_percent"],
                "db_pool_utilization_percent": telemetry["db_pool_utilization_percent"],
                "db_connection_status": telemetry["db_connection_status"],
                "server_status": telemetry["server_status"],
                "active_faults": telemetry.get("active_faults", []),
                "nodes": telemetry.get("nodes", []),
            },
            "silent_anomaly_detection": {
                "anomaly_score": detection.get("anomaly_score"),
                "silent_failure_detected": detection.get("silent_failure_detected"),
                "anomalies": detection.get("anomalies", []),
            },
            "predictive_risk": {
                "risk_score": prediction.get("risk_score"),
                "risk_level": prediction.get("risk_level"),
                "time_to_failure_label": prediction.get("time_to_failure_label"),
                "primary_risk_vector": prediction.get("primary_risk_vector"),
                "explanation": prediction.get("explanation"),
            },
            "historical_memory_matches": [
                {
                    "incident_id": m["incident_id"],
                    "title": m["title"],
                    "strategy_id": m["strategy_id"],
                    "similarity_percent": m.get("similarity_percent", 0),
                }
                for m in (memory_matches or [])[:3]
            ],
        }

        if self._enabled and self._client is not None:
            try:
                from google.genai import types

                system_instruction = (
                    "You are SENTINEL X, a Principal Cloud Reliability & AI Systems Engineer. "
                    "Analyze the supplied cloud telemetry JSON, statistical Z-score anomalies, "
                    "EWMA failure prediction, and historical incident matches. "
                    "STRICT GROUNDING RULE: Reference ONLY exact metrics, node IDs, anomaly codes, "
                    "and numbers present in the supplied JSON context. Never invent unsupported metrics, "
                    "stack traces, or external hostnames."
                )
                prompt = (
                    "Produce a structured Root Cause Analysis report for this telemetry snapshot:\n"
                    f"{json.dumps(context_payload, indent=2)}"
                )
                response = self._client.models.generate_content(
                    model=self._model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        system_instruction=system_instruction,
                        temperature=0.15,
                        response_mime_type="application/json",
                        response_schema=RcaOutputSchema,
                    ),
                )
                parsed = json.loads(response.text)
                validated = RcaOutputSchema(**parsed).model_dump()
                return {
                    "rca_id": rca_id,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "source": self._model_name,
                    "fallback_reason": None,
                    "matched_memory_ids": [m["incident_id"] for m in (memory_matches or [])[:3]],
                    "simulated": True,
                    **validated,
                }
            except Exception as exc:
                fallback = self._deterministic_fallback(
                    rca_id=rca_id,
                    telemetry=telemetry,
                    detection=detection,
                    prediction=prediction,
                    memory_matches=memory_matches or [],
                    fallback_reason=f"Gemini API fallback triggered ({exc.__class__.__name__}).",
                )
                return fallback

        return self._deterministic_fallback(
            rca_id=rca_id,
            telemetry=telemetry,
            detection=detection,
            prediction=prediction,
            memory_matches=memory_matches or [],
            fallback_reason="GEMINI_API_KEY not configured; using grounded deterministic RCA analyzer.",
        )

    def _deterministic_fallback(
        self,
        rca_id: str,
        telemetry: dict[str, Any],
        detection: dict[str, Any],
        prediction: dict[str, Any],
        memory_matches: list[dict[str, Any]],
        fallback_reason: str,
    ) -> dict[str, Any]:
        anomalies = detection.get("anomalies", [])
        active_faults = set(telemetry.get("active_faults", []))
        anomaly_codes = {a["anomaly_type"] for a in anomalies}
        signals = active_faults | anomaly_codes

        nodes = telemetry.get("nodes", [])
        hottest_node = max(
            nodes,
            key=lambda n: n.get("cpu_percent", 0) + n.get("memory_percent", 0) + n.get("latency_ms", 0) / 10.0,
            default={"node_id": "prod-api-cluster-01"},
        )["node_id"]

        if "db_latency_spike" in signals or "DB_POOL_EXHAUSTION" in signals:
            title = "Database Connection Pool Saturation & Latency Escalation"
            component = "primary-pg-db-01"
            strategy = "connection_pool_cache_reset"
            root_cause = (
                f"Telemetry shows DB pool utilization at {telemetry['db_pool_utilization_percent']}% "
                f"(status: {telemetry['db_connection_status']}) driving network latency to "
                f"{telemetry['network_latency_ms']}ms and elevating 5xx error rate to {telemetry['error_rate_percent']}%."
            )
            remediation = (
                "Simulate Connection Pool Reset & Cache Flush to release hung database leases "
                "and restore p95 query latency below 65ms prior to operator sign-off."
            )
        elif "memory_leak" in signals or "SILENT_MEMORY_CREEP" in signals:
            title = "Silent Unbounded Heap Memory Creep Prior to OOM"
            component = "checkout-worker-03"
            strategy = "graceful_pod_restart"
            mem_slope = prediction.get("metric_forecasts", {}).get("memory_percent", {}).get("slope_per_tick", 0.0)
            root_cause = (
                f"Memory utilization has climbed to {telemetry['memory_percent']}% with a positive regression "
                f"slope of {mem_slope:+.2f}%/tick. Rising GC overhead is pushing latency to "
                f"{telemetry['network_latency_ms']}ms ahead of an estimated {prediction['time_to_failure_label']} threshold breach."
            )
            remediation = (
                "Simulate Graceful Rolling Pod Restart to drain active worker requests, reclaim leaked heap "
                "memory, and verify readiness probes before re-enabling traffic."
            )
        elif "cpu_saturation" in signals or "CPU_CONTENTION" in signals:
            title = "Worker Thread CPU Saturation & Request Queueing"
            component = hottest_node
            strategy = "horizontal_autoscale_drain"
            root_cause = (
                f"CPU utilization reached {telemetry['cpu_percent']}% across {hottest_node}, causing thread "
                f"contention and inflating network latency to {telemetry['network_latency_ms']}ms."
            )
            remediation = (
                "Simulate Horizontal Auto-Scale + Traffic Drain to provision standby replicas and shed "
                "excess ingress load safely."
            )
        elif "ERROR_RATE_SURGE" in signals or "SILENT_LATENCY_DRIFT" in signals:
            title = "Elevated Service Error Rate & Downstream Latency Drift"
            component = hottest_node
            strategy = "circuit_breaker_throttle"
            root_cause = (
                f"Error rate rose to {telemetry['error_rate_percent']}% alongside {telemetry['network_latency_ms']}ms "
                f"latency, indicating retry amplification or downstream degradation."
            )
            remediation = (
                "Simulate Adaptive Circuit Breaker & Shedding to isolate failing downstream calls and "
                "halt cascading 5xx propagation."
            )
        else:
            title = "Cluster Operating Within Healthy Telemetry Baseline"
            component = "prod-api-cluster-01"
            strategy = "horizontal_autoscale_drain"
            root_cause = (
                f"All primary indicators remain nominal: CPU {telemetry['cpu_percent']}%, "
                f"Memory {telemetry['memory_percent']}%, Latency {telemetry['network_latency_ms']}ms, "
                f"Error Rate {telemetry['error_rate_percent']}%, DB Status {telemetry['db_connection_status']}."
            )
            remediation = "No urgent intervention needed. Continue passive EWMA drift monitoring."

        evidence = [a["summary"] for a in anomalies[:4]]
        if not evidence:
            evidence = [
                f"CPU {telemetry['cpu_percent']}%, Memory {telemetry['memory_percent']}%, "
                f"Latency {telemetry['network_latency_ms']}ms, Error Rate {telemetry['error_rate_percent']}%.",
                f"Prediction engine risk score: {prediction.get('risk_score', 0)}/100 ({prediction.get('risk_level', 'LOW')}).",
            ]

        factors = [
            f"Server health status: {telemetry['server_status']} | DB status: {telemetry['db_connection_status']}",
            f"Predicted Time-to-Failure: {prediction.get('time_to_failure_label', 'Stable')}",
        ]
        if memory_matches:
            top_mem = memory_matches[0]
            factors.append(
                f"Matches historical incident {top_mem['incident_id']} ({top_mem['similarity_percent']}% similarity; "
                f"previously resolved via {top_mem['strategy_name']})."
            )

        confidence = int(
            min(
                96,
                max(
                    68,
                    70 + len(anomalies) * 7 + (10 if memory_matches else 0),
                ),
            )
        )

        severity = prediction.get("risk_level", "LOW")
        if severity not in {"LOW", "MEDIUM", "HIGH", "CRITICAL"}:
            severity = "MEDIUM"

        return {
            "rca_id": rca_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "source": "deterministic-fallback",
            "fallback_reason": fallback_reason,
            "incident_title": title,
            "root_cause_summary": root_cause,
            "primary_component": component,
            "severity": severity,
            "evidence_chain": evidence,
            "contributing_factors": factors,
            "recommended_remediation": remediation,
            "recommended_strategy_id": strategy,
            "confidence_score": confidence,
            "matched_memory_ids": [m["incident_id"] for m in memory_matches[:3]],
            "simulated": True,
        }
