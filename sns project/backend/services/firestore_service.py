"""Firebase Cloud Firestore service with automatic local JSON persistence fallback."""

from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


def _build_seed_incidents() -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    return [
        {
            "incident_id": "INC-2026-0814",
            "title": "Silent Heap Creep in Checkout Worker Pool",
            "pattern_tags": ["SILENT_MEMORY_CREEP", "memory_leak"],
            "root_cause": "Unbounded in-memory session cache retention in checkout-worker-03 drove gradual heap growth and GC pauses.",
            "strategy_id": "graceful_pod_restart",
            "strategy_name": "Graceful Rolling Pod Restart",
            "severity": "HIGH",
            "approved_by": "Site Reliability Lead (Seeded)",
            "mttr_seconds": 44,
            "downtime_prevented_min": 42,
            "before_metrics": {
                "cpu_percent": 68.4,
                "memory_percent": 86.2,
                "network_latency_ms": 248.0,
                "error_rate_percent": 4.8,
            },
            "after_metrics": {
                "cpu_percent": 29.1,
                "memory_percent": 44.5,
                "network_latency_ms": 43.0,
                "error_rate_percent": 0.26,
            },
            "reuse_count": 3,
            "created_at": (now - timedelta(days=14)).isoformat(),
            "resolved_at": (now - timedelta(days=14)).isoformat(),
            "seeded": True,
            "simulated": True,
        },
        {
            "incident_id": "INC-2026-0902",
            "title": "Primary PostgreSQL Pool Exhaustion & Query Queuing",
            "pattern_tags": ["DB_POOL_EXHAUSTION", "SILENT_LATENCY_DRIFT", "db_latency_spike"],
            "root_cause": "Long-lived idle transactions saturated primary-pg-db-01 connection pool, cascading into API 504 timeouts.",
            "strategy_id": "connection_pool_cache_reset",
            "strategy_name": "Connection Pool Reset & Cache Flush",
            "severity": "CRITICAL",
            "approved_by": "Principal Cloud Architect (Seeded)",
            "mttr_seconds": 28,
            "downtime_prevented_min": 65,
            "before_metrics": {
                "cpu_percent": 74.0,
                "memory_percent": 61.5,
                "network_latency_ms": 620.0,
                "error_rate_percent": 11.4,
            },
            "after_metrics": {
                "cpu_percent": 31.2,
                "memory_percent": 46.8,
                "network_latency_ms": 41.5,
                "error_rate_percent": 0.24,
            },
            "reuse_count": 5,
            "created_at": (now - timedelta(days=9)).isoformat(),
            "resolved_at": (now - timedelta(days=9)).isoformat(),
            "seeded": True,
            "simulated": True,
        },
        {
            "incident_id": "INC-2026-1019",
            "title": "Burst Ingress CPU Thread Contention",
            "pattern_tags": ["CPU_CONTENTION", "cpu_saturation"],
            "root_cause": "Token-verification burst exhausted worker vCPU quota, stalling request scheduling.",
            "strategy_id": "horizontal_autoscale_drain",
            "strategy_name": "Horizontal Auto-Scale + Traffic Drain",
            "severity": "HIGH",
            "approved_by": "On-Call SRE (Seeded)",
            "mttr_seconds": 52,
            "downtime_prevented_min": 35,
            "before_metrics": {
                "cpu_percent": 93.1,
                "memory_percent": 58.2,
                "network_latency_ms": 385.0,
                "error_rate_percent": 6.2,
            },
            "after_metrics": {
                "cpu_percent": 25.4,
                "memory_percent": 45.0,
                "network_latency_ms": 39.8,
                "error_rate_percent": 0.21,
            },
            "reuse_count": 2,
            "created_at": (now - timedelta(days=4)).isoformat(),
            "resolved_at": (now - timedelta(days=4)).isoformat(),
            "seeded": True,
            "simulated": True,
        },
        {
            "incident_id": "INC-2026-1104",
            "title": "Downstream Payment Mesh Error Surge",
            "pattern_tags": ["ERROR_RATE_SURGE", "SILENT_LATENCY_DRIFT"],
            "root_cause": "Retry amplification against slow downstream gateway triggered cascading 5xx responses.",
            "strategy_id": "circuit_breaker_throttle",
            "strategy_name": "Adaptive Circuit Breaker & Shedding",
            "severity": "MEDIUM",
            "approved_by": "Release Commander (Seeded)",
            "mttr_seconds": 21,
            "downtime_prevented_min": 28,
            "before_metrics": {
                "cpu_percent": 59.0,
                "memory_percent": 53.4,
                "network_latency_ms": 310.0,
                "error_rate_percent": 7.9,
            },
            "after_metrics": {
                "cpu_percent": 32.0,
                "memory_percent": 48.1,
                "network_latency_ms": 47.0,
                "error_rate_percent": 0.34,
            },
            "reuse_count": 2,
            "created_at": (now - timedelta(days=1)).isoformat(),
            "resolved_at": (now - timedelta(days=1)).isoformat(),
            "seeded": True,
            "simulated": True,
        },
    ]


class FirestoreService:
    """Persists incidents, RCA diagnostics, and simulations in Firestore or local JSON fallback."""

    def __init__(self, data_dir: Path, credentials_path: str | None = None) -> None:
        self._lock = threading.RLock()
        self._store_path = data_dir / "sentinel_store.json"
        self._db = None
        self._mode = "local_json"
        self._init_detail = "Using local JSON fallback store (data/sentinel_store.json)."

        self._try_init_firestore(credentials_path)
        if self._mode == "local_json":
            self._ensure_local_store()
        else:
            self._ensure_firestore_seed()

    def _try_init_firestore(self, credentials_path: str | None) -> None:
        candidate = credentials_path
        if not candidate:
            default_key = self._store_path.parent.parent / "serviceAccountKey.json"
            if default_key.exists():
                candidate = str(default_key)

        if not candidate or not Path(candidate).exists():
            return

        try:
            import firebase_admin
            from firebase_admin import credentials, firestore

            if not firebase_admin._apps:
                cred = credentials.Certificate(candidate)
                firebase_admin.initialize_app(cred)
            self._db = firestore.client()
            self._mode = "firestore"
            self._init_detail = f"Connected to Firebase Cloud Firestore via {Path(candidate).name}."
        except Exception as exc:  # pragma: no cover - graceful runtime fallback
            self._db = None
            self._mode = "local_json"
            self._init_detail = f"Firestore unavailable ({exc}); using local JSON fallback."

    def _ensure_local_store(self) -> None:
        with self._lock:
            if self._store_path.exists():
                try:
                    data = json.loads(self._store_path.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and "incidents" in data:
                        return
                except Exception:
                    pass
            initial = {
                "incidents": _build_seed_incidents(),
                "rca_reports": [],
                "simulations": [],
            }
            self._write_local(initial)

    def _ensure_firestore_seed(self) -> None:
        try:
            docs = list(self._db.collection("sentinel_incidents").limit(1).stream())
            if not docs:
                for inc in _build_seed_incidents():
                    self._db.collection("sentinel_incidents").document(inc["incident_id"]).set(inc)
        except Exception:
            pass

    def _read_local(self) -> dict[str, Any]:
        with self._lock:
            self._ensure_local_store()
            return json.loads(self._store_path.read_text(encoding="utf-8"))

    def _write_local(self, payload: dict[str, Any]) -> None:
        with self._lock:
            tmp_path = self._store_path.with_suffix(".tmp")
            tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
            tmp_path.replace(self._store_path)

    def get_backend_status(self) -> dict[str, Any]:
        return {
            "mode": self._mode,
            "connected": True,
            "detail": self._init_detail,
        }

    def save_incident(self, incident: dict[str, Any]) -> dict[str, Any]:
        if self._mode == "firestore" and self._db is not None:
            try:
                self._db.collection("sentinel_incidents").document(incident["incident_id"]).set(incident)
                return incident
            except Exception:
                pass

        with self._lock:
            store = self._read_local()
            store["incidents"].insert(0, incident)
            self._write_local(store)
        return incident

    def get_incidents(self, limit: int = 50) -> list[dict[str, Any]]:
        if self._mode == "firestore" and self._db is not None:
            try:
                docs = (
                    self._db.collection("sentinel_incidents")
                    .order_by("created_at", direction="DESCENDING")
                    .limit(limit)
                    .stream()
                )
                return [d.to_dict() for d in docs]
            except Exception:
                pass

        store = self._read_local()
        incidents = sorted(
            store.get("incidents", []),
            key=lambda item: item.get("created_at", ""),
            reverse=True,
        )
        return incidents[:limit]

    def save_rca_report(self, report: dict[str, Any]) -> dict[str, Any]:
        if self._mode == "firestore" and self._db is not None:
            try:
                self._db.collection("sentinel_rca_reports").document(report["rca_id"]).set(report)
                return report
            except Exception:
                pass

        with self._lock:
            store = self._read_local()
            store.setdefault("rca_reports", []).insert(0, report)
            store["rca_reports"] = store["rca_reports"][:40]
            self._write_local(store)
        return report

    def get_rca_reports(self, limit: int = 15) -> list[dict[str, Any]]:
        if self._mode == "firestore" and self._db is not None:
            try:
                docs = (
                    self._db.collection("sentinel_rca_reports")
                    .order_by("created_at", direction="DESCENDING")
                    .limit(limit)
                    .stream()
                )
                return [d.to_dict() for d in docs]
            except Exception:
                pass

        store = self._read_local()
        return store.get("rca_reports", [])[:limit]

    def save_simulation_record(self, sim: dict[str, Any]) -> dict[str, Any]:
        if self._mode == "firestore" and self._db is not None:
            try:
                self._db.collection("sentinel_simulations").document(sim["simulation_id"]).set(sim)
                return sim
            except Exception:
                pass

        with self._lock:
            store = self._read_local()
            sims = [s for s in store.get("simulations", []) if s.get("simulation_id") != sim["simulation_id"]]
            sims.insert(0, sim)
            store["simulations"] = sims[:40]
            self._write_local(store)
        return sim

    def find_matching_memories(
        self, anomalies: list[dict[str, Any]], active_faults: list[str]
    ) -> list[dict[str, Any]]:
        """Retrieve historical incidents matching current anomaly codes or fault vectors."""
        signals = {a["anomaly_type"] for a in anomalies} | set(active_faults)
        incidents = self.get_incidents(limit=50)
        if not signals:
            return []

        matches: list[dict[str, Any]] = []
        for inc in incidents:
            tags = set(inc.get("pattern_tags", []))
            overlap = signals & tags
            if overlap:
                similarity = int(min(98, 62 + len(overlap) * 18))
                matches.append(
                    {
                        **inc,
                        "matched_signals": sorted(overlap),
                        "similarity_percent": similarity,
                    }
                )
        matches.sort(key=lambda m: (-m["similarity_percent"], -m.get("reuse_count", 0)))
        return matches

    def increment_reuse_count(self, incident_ids: list[str]) -> None:
        if not incident_ids:
            return
        target = set(incident_ids)
        if self._mode == "firestore" and self._db is not None:
            try:
                from google.cloud import firestore as gc_firestore

                for iid in target:
                    self._db.collection("sentinel_incidents").document(iid).update(
                        {"reuse_count": gc_firestore.Increment(1)}
                    )
                return
            except Exception:
                pass

        with self._lock:
            store = self._read_local()
            changed = False
            for inc in store.get("incidents", []):
                if inc.get("incident_id") in target:
                    inc["reuse_count"] = int(inc.get("reuse_count", 0)) + 1
                    changed = True
            if changed:
                self._write_local(store)

    def get_analytics_summary(self) -> dict[str, Any]:
        """Compute before-vs-after recovery benchmarks, MTTR, and downtime prevented."""
        incidents = self.get_incidents(limit=100)
        if not incidents:
            return {
                "total_resolved_incidents": 0,
                "mttr_seconds": 0,
                "avg_error_rate_drop_percent": 0.0,
                "avg_latency_drop_percent": 0.0,
                "total_downtime_prevented_min": 0,
                "before_after_series": [],
                "strategy_distribution": {},
                "incidents": [],
                "simulated": True,
            }

        mttr_list = [float(i.get("mttr_seconds", 40)) for i in incidents]
        downtime_total = sum(int(i.get("downtime_prevented_min", 25)) for i in incidents)

        err_drops = []
        lat_drops = []
        before_after_series = []
        strategy_counts: dict[str, int] = {}

        for inc in reversed(incidents[:12]):
            before = inc.get("before_metrics", {})
            after = inc.get("after_metrics", {})
            b_err = float(before.get("error_rate_percent", 0.0))
            a_err = float(after.get("error_rate_percent", 0.0))
            b_lat = float(before.get("network_latency_ms", 0.0))
            a_lat = float(after.get("network_latency_ms", 0.0))

            if b_err > 0:
                err_drops.append(max(0.0, (b_err - a_err) / b_err * 100.0))
            if b_lat > 0:
                lat_drops.append(max(0.0, (b_lat - a_lat) / b_lat * 100.0))

            sname = inc.get("strategy_name", inc.get("strategy_id", "Unknown"))
            strategy_counts[sname] = strategy_counts.get(sname, 0) + 1

            before_after_series.append(
                {
                    "incident_id": inc["incident_id"],
                    "label": inc["incident_id"],
                    "before_error_rate": round(b_err, 2),
                    "after_error_rate": round(a_err, 2),
                    "before_latency_ms": round(b_lat, 1),
                    "after_latency_ms": round(a_lat, 1),
                    "before_memory_percent": round(float(before.get("memory_percent", 45.0)), 1),
                    "after_memory_percent": round(float(after.get("memory_percent", 44.0)), 1),
                    "mttr_seconds": inc.get("mttr_seconds", 35),
                }
            )

        return {
            "total_resolved_incidents": len(incidents),
            "mttr_seconds": round(sum(mttr_list) / len(mttr_list), 1),
            "avg_error_rate_drop_percent": round(sum(err_drops) / len(err_drops), 1) if err_drops else 0.0,
            "avg_latency_drop_percent": round(sum(lat_drops) / len(lat_drops), 1) if lat_drops else 0.0,
            "total_downtime_prevented_min": downtime_total,
            "total_pattern_reuses": sum(int(i.get("reuse_count", 0)) for i in incidents),
            "before_after_series": before_after_series,
            "strategy_distribution": strategy_counts,
            "incidents": incidents[:15],
            "simulated": True,
        }
