/* SENTINEL X — Command-Center SPA Controller */

(function () {
  const VIEW_TITLES = {
    dashboard: "Operations Dashboard",
    monitoring: "Infrastructure Monitoring",
    detection: "Failure Detection",
    rca: "AI Root Cause Analysis",
    simulation: "Simulation & Recovery",
    memory: "Learning Memory",
    analytics: "Performance Analytics",
  };

  const state = {
    currentView: "dashboard",
    pollingEnabled: true,
    pollTimer: null,
    latestPayload: null,
    latestRca: null,
    latestSimulation: null,
    memoryCache: null,
  };

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function showToast(message, variant = "info") {
    const el = document.getElementById("toastBanner");
    el.textContent = message;
    el.className = `toast-banner ${variant}`;
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.add("hidden"), 4500);
  }

  async function apiFetch(url, options = {}) {
    const resp = await fetch(url, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.error || `Request failed (${resp.status})`);
    }
    return data;
  }

  function switchView(viewName) {
    if (!VIEW_TITLES[viewName]) return;
    state.currentView = viewName;
    document.getElementById("currentViewTitle").textContent = VIEW_TITLES[viewName];

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    document.querySelectorAll(".view").forEach((section) => {
      section.classList.toggle("active", section.id === `view-${viewName}`);
    });

    if (viewName === "memory") loadMemory();
    if (viewName === "analytics") loadAnalytics();
  }

  function statusClass(level) {
    const low = String(level || "").toLowerCase();
    if (low === "critical") return "critical";
    if (low === "high" || low === "degraded") return "degraded";
    if (low === "medium" || low === "warning") return "warning";
    return "";
  }

  function renderTelemetryState(payload) {
    state.latestPayload = payload;
    const t = payload.telemetry;
    const det = payload.detection;
    const pred = payload.prediction;

    // Topbar
    const topStatus = document.getElementById("topClusterStatus");
    topStatus.className = `status-chip ${statusClass(t.server_status)}`;
    document.getElementById("topClusterStatusText").textContent = t.server_status;

    const riskChip = document.getElementById("topRiskChip");
    riskChip.className = `status-chip risk-${String(pred.risk_level).toLowerCase()}`;
    document.getElementById("topRiskLabel").textContent = `${pred.risk_level} (${pred.risk_score})`;

    // Sidebar badge
    const navBadge = document.getElementById("navAnomalyBadge");
    if (det.anomaly_count > 0) {
      navBadge.textContent = det.anomaly_count;
      navBadge.classList.remove("hidden");
    } else {
      navBadge.classList.add("hidden");
    }

    // Dashboard KPIs
    document.getElementById("kpiServerStatus").textContent = t.server_status;
    document.getElementById("kpiDbStatus").textContent = `DB: ${t.db_connection_status} (${t.db_pool_utilization_percent}%)`;
    document.getElementById("kpiRiskScore").textContent = `${pred.risk_score} / 100`;
    document.getElementById("kpiRiskLevel").textContent = `Level: ${pred.risk_level}`;
    document.getElementById("kpiTtf").textContent = pred.time_to_failure_label;
    document.getElementById("kpiPrimaryVector").textContent = `Vector: ${pred.primary_risk_vector}`;
    document.getElementById("kpiCpuMem").textContent = `${t.cpu_percent}% / ${t.memory_percent}%`;
    document.getElementById("kpiRps").textContent = `Throughput: ${t.requests_per_sec} req/s`;
    document.getElementById("kpiLatErr").textContent = `${t.network_latency_ms}ms / ${t.error_rate_percent}%`;
    document.getElementById("kpiSilentCount").textContent = `Silent Anomalies: ${det.anomalies.filter((a) => a.silent_failure).length}`;

    document.getElementById("dashPredictionExplanation").textContent = pred.explanation;

    // Fault toggles active state
    const activeFaults = new Set(t.active_faults || []);
    document.querySelectorAll(".fault-btn").forEach((btn) => {
      btn.classList.toggle("active", activeFaults.has(btn.dataset.fault));
    });

    // Alert feeds
    renderAlertFeed("dashAlertFeed", det.anomalies);
    renderAlertFeed("detectionAnomalyFeed", det.anomalies);
    document.getElementById("dashAlertCountBadge").textContent = `${det.anomaly_count} Active`;
    document.getElementById("detectionScorePill").textContent = `Anomaly Score: ${det.anomaly_score}/100`;

    // Nodes table
    const nodesBody = document.getElementById("nodesTableBody");
    nodesBody.innerHTML = (t.nodes || [])
      .map(
        (n) => `
      <tr>
        <td>${escapeHtml(n.node_id)}</td>
        <td>${escapeHtml(n.role)}</td>
        <td><span class="meta-pill ${n.status === "CRITICAL" ? "crit" : n.status !== "HEALTHY" ? "warn" : "emerald"}">${escapeHtml(n.status)}</span></td>
        <td>${n.cpu_percent}%</td>
        <td>${n.memory_percent}%</td>
        <td>${n.latency_ms} ms</td>
        <td>${n.error_rate_percent}%</td>
      </tr>`
      )
      .join("");

    // Detection matrix
    const matrixBody = document.getElementById("detectionMatrixBody");
    matrixBody.innerHTML = (det.metric_profiles || [])
      .map(
        (m) => `
      <tr>
        <td>${escapeHtml(m.label)}</td>
        <td>${m.baseline_mean}${escapeHtml(m.unit)}</td>
        <td>${m.actual}${escapeHtml(m.unit)}</td>
        <td>${m.z_score}</td>
        <td>${m.slope_per_tick > 0 ? "+" : ""}${m.slope_per_tick}</td>
        <td><span class="meta-pill ${m.status === "CRITICAL" ? "crit" : m.status !== "NORMAL" ? "warn" : "emerald"}">${escapeHtml(m.status)}</span></td>
      </tr>`
      )
      .join("");

    // Charts
    if (window.SentinelCharts) {
      window.SentinelCharts.updateTelemetryCharts(payload.history || [], det, pred);
    }
  }

  function renderAlertFeed(containerId, anomalies) {
    const el = document.getElementById(containerId);
    if (!anomalies || !anomalies.length) {
      el.innerHTML = `<div class="empty-state">No anomalies detected. Cluster tracking nominal rolling baseline.</div>`;
      return;
    }
    el.innerHTML = anomalies
      .map(
        (a) => `
      <div class="alert-card ${escapeHtml(a.severity)}">
        <div class="alert-top">
          <span>${escapeHtml(a.anomaly_type)} ${a.silent_failure ? '<span class="meta-pill warn">SILENT DRIFT</span>' : ""}</span>
          <span class="mono">Z=${a.z_score} | Conf ${a.confidence}%</span>
        </div>
        <div class="alert-body">${escapeHtml(a.summary)}</div>
      </div>`
      )
      .join("");
  }

  async function refreshHealth() {
    try {
      const data = await apiFetch("/api/health");
      const storageEl = document.getElementById("storageModeBadge");
      storageEl.textContent = data.storage.mode === "firestore" ? "Firestore" : "Local JSON";
      storageEl.className = `meta-pill ${data.storage.mode === "firestore" ? "emerald" : ""}`;

      const gemEl = document.getElementById("geminiModeBadge");
      gemEl.textContent = data.gemini.enabled ? "Gemini 2.5 Flash" : "Fallback RCA";
      gemEl.className = `meta-pill ${data.gemini.enabled ? "emerald" : "warn"}`;
    } catch (err) {
      showToast(`Health check failed: ${err.message}`, "error");
    }
  }

  async function pollTelemetry(advance = true) {
    try {
      const data = await apiFetch(`/api/telemetry?tick=${advance ? "true" : "false"}&limit=45`);
      renderTelemetryState(data);
    } catch (err) {
      showToast(`Telemetry error: ${err.message}`, "error");
    }
  }

  async function toggleFault(faultType) {
    const active = new Set((state.latestPayload?.telemetry?.active_faults) || []);
    const willEnable = faultType === "clear" ? false : !active.has(faultType);
    try {
      const data = await apiFetch("/api/inject-fault", {
        method: "POST",
        body: JSON.stringify({ fault_type: faultType, enabled: willEnable }),
      });
      renderTelemetryState(data);
      showToast(
        faultType === "clear"
          ? "Cleared all simulated faults."
          : `${willEnable ? "Injected" : "Disabled"} simulated fault: ${faultType}`,
        willEnable ? "info" : "success"
      );
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function runRcaAnalysis() {
    const container = document.getElementById("rcaResultContainer");
    container.innerHTML = `<div class="rca-empty">Analyzing telemetry &amp; Z-score evidence with Gemini 2.5 Flash...</div>`;
    try {
      const data = await apiFetch("/api/analyze-rca", { method: "POST", body: JSON.stringify({}) });
      state.latestRca = data.rca;
      const r = data.rca;

      container.innerHTML = `
        <div class="rca-card">
          <div class="rca-header-row">
            <div>
              <div class="mono" style="font-size:11px;color:#94a3b8">${escapeHtml(r.rca_id)} &bull; Source: ${escapeHtml(r.source)}</div>
              <h3 style="font-size:17px;margin-top:2px">${escapeHtml(r.incident_title)}</h3>
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              <span class="meta-pill ${r.severity === "CRITICAL" ? "crit" : "warn"}">${escapeHtml(r.severity)}</span>
              <span class="meta-pill emerald">Confidence: ${r.confidence_score}%</span>
              <span class="meta-pill">Component: ${escapeHtml(r.primary_component)}</span>
            </div>
          </div>
          ${r.fallback_reason ? `<div class="meta-pill warn" style="align-self:flex-start">${escapeHtml(r.fallback_reason)}</div>` : ""}
          <div class="prediction-box"><strong>Root Cause:</strong> ${escapeHtml(r.root_cause_summary)}</div>
          <div class="rca-lists">
            <div class="rca-box">
              <h3>Telemetry Evidence Chain</h3>
              <ul>${(r.evidence_chain || []).map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>
            </div>
            <div class="rca-box">
              <h3>Contributing Factors</h3>
              <ul>${(r.contributing_factors || []).map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
            </div>
          </div>
          <div class="rca-box">
            <h3>Recommended Safe Remediation</h3>
            <p style="font-size:13px;color:#e2e8f0">${escapeHtml(r.recommended_remediation)}</p>
            <div style="margin-top:10px;display:flex;gap:10px;align-items:center">
              <span class="meta-pill emerald">Target Playbook: ${escapeHtml(r.recommended_strategy_id)}</span>
              <button class="btn btn-primary btn-sm" id="rcaProceedToSimBtn">Simulate Recommended Recovery &rarr;</button>
            </div>
          </div>
        </div>
      `;

      const proceedBtn = document.getElementById("rcaProceedToSimBtn");
      if (proceedBtn) {
        proceedBtn.addEventListener("click", () => {
          switchView("simulation");
          runSimulation();
        });
      }

      const matchesEl = document.getElementById("rcaMemoryMatches");
      const matches = data.memory_matches || [];
      matchesEl.innerHTML = matches.length
        ? matches.map((m) => renderMemoryCard(m, true)).join("")
        : `<div class="empty-state">No direct historical incident match for current pattern.</div>`;

      showToast("AI Root Cause Analysis complete.", "success");
    } catch (err) {
      container.innerHTML = `<div class="rca-empty">RCA failed: ${escapeHtml(err.message)}</div>`;
      showToast(err.message, "error");
    }
  }

  async function runSimulation() {
    try {
      const sim = await apiFetch("/api/simulate-recovery", { method: "POST", body: JSON.stringify({}) });
      state.latestSimulation = sim;

      document.getElementById("simSummaryBanner").innerHTML = `
        <strong>Simulation ${escapeHtml(sim.simulation_id)} [SIMULATED]:</strong>
        Evaluated 4 recovery strategies against risk level <strong>${escapeHtml(sim.risk_level)} (${sim.risk_score}/100)</strong>.
        Safest recommendation: <strong>${escapeHtml(sim.recommended_strategy_name)}</strong>.
      `;

      const grid = document.getElementById("simStrategiesGrid");
      grid.innerHTML = sim.strategies
        .map(
          (s) => `
        <article class="strategy-card glass ${s.is_safest_recommended ? "recommended" : ""}">
          <div class="panel-head">
            <div>
              <div style="font-size:11px;color:#94a3b8">${escapeHtml(s.category)}</div>
              <h3 style="font-size:15px">${escapeHtml(s.name)}</h3>
            </div>
            ${s.is_safest_recommended ? `<span class="meta-pill emerald">SAFEST PICK</span>` : `<span class="sim-mini">[SIMULATED]</span>`}
          </div>
          <p style="font-size:12px;color:#cbd5e1">${escapeHtml(s.description)}</p>
          <div class="strategy-metrics">
            <div class="s-metric"><span>Safety Score</span>${s.safety_score}/100</div>
            <div class="s-metric"><span>Success Prob</span>${s.success_probability}%</div>
            <div class="s-metric"><span>Recovery Time</span>${s.simulated_recovery_time_sec}s</div>
            <div class="s-metric"><span>Avail. Impact</span>${s.availability_impact_percent}%</div>
          </div>
          <ul class="step-list">${s.execution_steps.map((st) => `<li>${escapeHtml(st)}</li>`).join("")}</ul>
          <div class="mono" style="font-size:11px;color:#6ee7b7">
            Post-Recovery Twin: CPU ${s.post_recovery_telemetry.cpu_percent}% | Mem ${s.post_recovery_telemetry.memory_percent}% | Lat ${s.post_recovery_telemetry.network_latency_ms}ms
          </div>
        </article>`
        )
        .join("");

      if (window.SentinelCharts) {
        window.SentinelCharts.updateSimulationChart(sim.strategies);
      }

      // Wire HITL Gate
      const select = document.getElementById("hitlStrategySelect");
      select.innerHTML = sim.strategies
        .map(
          (s) =>
            `<option value="${escapeHtml(s.strategy_id)}" ${s.is_safest_recommended ? "selected" : ""}>${escapeHtml(s.name)} (Safety ${s.safety_score}/100)</option>`
        )
        .join("");

      document.getElementById("hitlGateStatus").textContent = "PENDING HUMAN APPROVAL";
      document.getElementById("hitlGateStatus").className = "meta-pill warn";
      document.getElementById("hitlConfirmCheckbox").checked = false;
      document.getElementById("hitlApproveBtn").disabled = true;
      document.getElementById("hitlResolutionOutput").classList.add("hidden");

      showToast(`Simulation ${sim.simulation_id} ready for human approval.`, "info");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function submitHumanApproval(event) {
    event.preventDefault();
    if (!state.latestSimulation) {
      showToast("Run a recovery simulation first.", "error");
      return;
    }

    const strategyId = document.getElementById("hitlStrategySelect").value;
    const operatorName = document.getElementById("hitlOperatorInput").value.trim();
    const notes = document.getElementById("hitlNotesInput").value.trim();
    const confirmed = document.getElementById("hitlConfirmCheckbox").checked;

    try {
      const res = await apiFetch("/api/approve-recovery", {
        method: "POST",
        body: JSON.stringify({
          simulation_id: state.latestSimulation.simulation_id,
          strategy_id: strategyId,
          operator_confirmed: confirmed,
          operator_name: operatorName,
          notes,
        }),
      });

      renderTelemetryState(res);
      document.getElementById("hitlGateStatus").textContent = "APPROVED & EXECUTED [SIMULATED]";
      document.getElementById("hitlGateStatus").className = "meta-pill emerald";
      document.getElementById("hitlApproveBtn").disabled = true;

      const out = document.getElementById("hitlResolutionOutput");
      out.classList.remove("hidden");
      out.className = "prediction-box";
      out.innerHTML = `
        <strong>Incident ${escapeHtml(res.incident.incident_id)} Resolved!</strong>
        Approved by <strong>${escapeHtml(res.incident.approved_by)}</strong> using
        <em>${escapeHtml(res.chosen_strategy.name)}</em>.
        Error rate dropped from ${res.incident.before_metrics.error_rate_percent}% &rarr; ${res.incident.after_metrics.error_rate_percent}%.
        Saved to Learning Memory &amp; Performance Analytics.
      `;

      state.latestSimulation = null;
      showToast(`Recovery approved & cluster stabilized (${res.incident.incident_id}).`, "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  function renderMemoryCard(inc, isMatched) {
    return `
      <article class="memory-card ${isMatched ? "matched" : ""}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span class="mono" style="font-size:12px;color:#93c5fd">${escapeHtml(inc.incident_id)}</span>
          <div style="display:flex;gap:6px">
            ${isMatched ? `<span class="meta-pill warn">MATCH ${inc.similarity_percent}%</span>` : ""}
            <span class="meta-pill emerald">Reused ${inc.reuse_count || 0}x</span>
          </div>
        </div>
        <h3 style="font-size:14.5px">${escapeHtml(inc.title)}</h3>
        <p style="font-size:12px;color:#cbd5e1">${escapeHtml(inc.root_cause)}</p>
        <div class="tag-row">
          ${(inc.pattern_tags || []).map((t) => `<span class="meta-pill">${escapeHtml(t)}</span>`).join("")}
        </div>
        <div class="mono" style="font-size:11.5px;color:#6ee7b7">
          Playbook: ${escapeHtml(inc.strategy_name)} &bull; MTTR: ${inc.mttr_seconds}s &bull; Saved: ${inc.downtime_prevented_min}m
        </div>
      </article>
    `;
  }

  async function loadMemory() {
    try {
      const data = await apiFetch("/api/memory");
      state.memoryCache = data;
      document.getElementById("memTotalEntries").textContent = `${data.total_entries} Incidents`;
      document.getElementById("memTotalReuses").textContent = `${data.total_reuses} Pattern Reuses`;
      renderMemoryList();
    } catch (err) {
      showToast(`Failed to load memory: ${err.message}`, "error");
    }
  }

  function renderMemoryList() {
    if (!state.memoryCache) return;
    const query = (document.getElementById("memorySearchInput").value || "").trim().toLowerCase();
    const matchedIds = new Set(state.memoryCache.matched_incident_ids || []);
    const activeMap = new Map((state.memoryCache.active_matches || []).map((m) => [m.incident_id, m]));

    const banner = document.getElementById("memoryActiveMatchesBanner");
    if (matchedIds.size > 0) {
      banner.className = "prediction-box";
      banner.textContent = `${matchedIds.size} historical incident(s) match your active telemetry anomalies and can guide immediate remediation.`;
    } else {
      banner.className = "hidden";
    }

    const filtered = (state.memoryCache.incidents || []).filter((inc) => {
      if (!query) return true;
      const hay = `${inc.incident_id} ${inc.title} ${inc.root_cause} ${inc.strategy_name} ${(inc.pattern_tags || []).join(" ")}`.toLowerCase();
      return hay.includes(query);
    });

    const grid = document.getElementById("memoryCardsGrid");
    grid.innerHTML = filtered.length
      ? filtered
          .map((inc) => {
            const enriched = activeMap.get(inc.incident_id) || inc;
            return renderMemoryCard(enriched, matchedIds.has(inc.incident_id));
          })
          .join("")
      : `<div class="empty-state">No historical incidents match "${escapeHtml(query)}".</div>`;
  }

  async function loadAnalytics() {
    try {
      const data = await apiFetch("/api/analytics");
      document.getElementById("anaTotalIncidents").textContent = data.total_resolved_incidents;
      document.getElementById("anaMttr").textContent = `${data.mttr_seconds}s`;
      document.getElementById("anaErrDrop").textContent = `${data.avg_error_rate_drop_percent}%`;
      document.getElementById("anaLatDrop").textContent = `${data.avg_latency_drop_percent}%`;
      document.getElementById("anaDowntime").textContent = `${data.total_downtime_prevented_min} min`;

      const tbody = document.getElementById("analyticsLedgerBody");
      tbody.innerHTML = (data.incidents || [])
        .map(
          (inc) => `
        <tr>
          <td>${escapeHtml(inc.incident_id)}</td>
          <td style="font-family:var(--font-sans)">${escapeHtml(inc.title)}</td>
          <td style="font-family:var(--font-sans)">${escapeHtml(inc.strategy_name)}</td>
          <td style="font-family:var(--font-sans)">${escapeHtml(inc.approved_by || "Operator")}</td>
          <td>${inc.mttr_seconds}s</td>
          <td>${inc.before_metrics?.error_rate_percent ?? 0}% &rarr; ${inc.after_metrics?.error_rate_percent ?? 0}%</td>
          <td>${inc.downtime_prevented_min} min</td>
        </tr>`
        )
        .join("");

      if (window.SentinelCharts) {
        window.SentinelCharts.updateAnalyticsCharts(data);
      }
    } catch (err) {
      showToast(`Analytics error: ${err.message}`, "error");
    }
  }

  function startPolling() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (state.pollingEnabled) pollTelemetry(true);
    }, 2000);
  }

  function initEvents() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.querySelectorAll(".pipe-step").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.nav;
        switchView(target);
        if (btn.id === "dashRunRcaBtn") runRcaAnalysis();
        if (btn.id === "dashRunSimBtn") runSimulation();
      });
    });

    document.querySelectorAll(".fault-btn").forEach((btn) => {
      btn.addEventListener("click", () => toggleFault(btn.dataset.fault));
    });

    document.getElementById("clearFaultsBtn").addEventListener("click", () => toggleFault("clear"));

    document.getElementById("quickAdvance5Btn").addEventListener("click", async () => {
      for (let i = 0; i < 5; i += 1) {
        await pollTelemetry(true);
      }
      showToast("Fast-forwarded +5 simulated telemetry ticks.", "info");
    });

    document.getElementById("stepTickBtn").addEventListener("click", () => pollTelemetry(true));

    document.getElementById("togglePollingBtn").addEventListener("click", (e) => {
      state.pollingEnabled = !state.pollingEnabled;
      e.currentTarget.textContent = state.pollingEnabled ? "Live: ON" : "Live: PAUSED";
    });

    document.getElementById("resetDemoBtn").addEventListener("click", async () => {
      try {
        const data = await apiFetch("/api/reset-demo", { method: "POST", body: JSON.stringify({}) });
        state.latestRca = null;
        state.latestSimulation = null;
        renderTelemetryState(data);
        showToast("Demo cluster reset to healthy baseline.", "success");
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("runRcaBtn").addEventListener("click", runRcaAnalysis);
    document.getElementById("runSimulationBtn").addEventListener("click", runSimulation);

    document.getElementById("hitlConfirmCheckbox").addEventListener("change", (e) => {
      document.getElementById("hitlApproveBtn").disabled = !(e.currentTarget.checked && state.latestSimulation);
    });

    document.getElementById("hitlForm").addEventListener("submit", submitHumanApproval);
    document.getElementById("memorySearchInput").addEventListener("input", renderMemoryList);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initEvents();
    await refreshHealth();
    await pollTelemetry(false);
    startPolling();
  });
})();
