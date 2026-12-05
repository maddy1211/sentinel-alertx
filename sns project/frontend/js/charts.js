/* SENTINEL X — Chart.js Manager with graceful offline/missing-CDN fallback */

(function () {
  const charts = {};

  function hasChartJs() {
    return typeof window.Chart !== "undefined";
  }

  function commonOptions(yTitle) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          labels: { color: "#cbd5e1", font: { family: "JetBrains Mono, monospace", size: 11 } },
        },
      },
      scales: {
        x: {
          ticks: { color: "#64748b", maxTicksLimit: 8, font: { family: "JetBrains Mono, monospace", size: 10 } },
          grid: { color: "rgba(148,163,184,0.08)" },
        },
        y: {
          title: { display: Boolean(yTitle), text: yTitle || "", color: "#94a3b8", font: { size: 11 } },
          ticks: { color: "#94a3b8", font: { family: "JetBrains Mono, monospace", size: 10 } },
          grid: { color: "rgba(148,163,184,0.1)" },
        },
      },
    };
  }

  function upsertLineChart(canvasId, labels, datasets, yTitle) {
    if (!hasChartJs()) return;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    if (charts[canvasId]) {
      charts[canvasId].data.labels = labels;
      charts[canvasId].data.datasets = datasets;
      charts[canvasId].update("none");
      return;
    }

    charts[canvasId] = new window.Chart(canvas.getContext("2d"), {
      type: "line",
      data: { labels, datasets },
      options: commonOptions(yTitle),
    });
  }

  function upsertBarChart(canvasId, labels, datasets, yTitle) {
    if (!hasChartJs()) return;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    if (charts[canvasId]) {
      charts[canvasId].data.labels = labels;
      charts[canvasId].data.datasets = datasets;
      charts[canvasId].update("none");
      return;
    }

    charts[canvasId] = new window.Chart(canvas.getContext("2d"), {
      type: "bar",
      data: { labels, datasets },
      options: commonOptions(yTitle),
    });
  }

  function upsertDoughnutChart(canvasId, labels, values) {
    if (!hasChartJs()) return;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const palette = ["#2563EB", "#10B981", "#F59E0B", "#8B5CF6", "#EF4444"];
    if (charts[canvasId]) {
      charts[canvasId].data.labels = labels;
      charts[canvasId].data.datasets[0].data = values;
      charts[canvasId].update("none");
      return;
    }

    charts[canvasId] = new window.Chart(canvas.getContext("2d"), {
      type: "doughnut",
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: palette,
            borderColor: "#060B19",
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: "bottom",
            labels: { color: "#cbd5e1", font: { size: 11 } },
          },
        },
      },
    });
  }

  window.SentinelCharts = {
    updateTelemetryCharts(history, detection, prediction) {
      const labels = history.map((h) => `T${h.tick}`);
      const cpu = history.map((h) => h.cpu_percent);
      const mem = history.map((h) => h.memory_percent);
      const lat = history.map((h) => h.network_latency_ms);
      const err = history.map((h) => h.error_rate_percent);
      const pool = history.map((h) => h.db_pool_utilization_percent);

      upsertLineChart(
        "dashOverviewChart",
        labels,
        [
          {
            label: "Memory %",
            data: mem,
            borderColor: "#3B82F6",
            backgroundColor: "rgba(59, 130, 246, 0.14)",
            fill: true,
            tension: 0.3,
            pointRadius: 0,
          },
          {
            label: "CPU %",
            data: cpu,
            borderColor: "#10B981",
            backgroundColor: "rgba(16, 185, 129, 0.08)",
            fill: true,
            tension: 0.3,
            pointRadius: 0,
          },
        ],
        "%"
      );

      upsertLineChart(
        "infraCpuMemChart",
        labels,
        [
          {
            label: "CPU % [SIM]",
            data: cpu,
            borderColor: "#10B981",
            backgroundColor: "rgba(16, 185, 129, 0.14)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
          {
            label: "Memory % [SIM]",
            data: mem,
            borderColor: "#3B82F6",
            backgroundColor: "rgba(59, 130, 246, 0.14)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
        ],
        "Percent (%)"
      );

      upsertLineChart(
        "infraLatencyChart",
        labels,
        [
          {
            label: "Network Latency (ms) [SIM]",
            data: lat,
            borderColor: "#F59E0B",
            backgroundColor: "rgba(245, 158, 11, 0.16)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
        ],
        "ms"
      );

      upsertLineChart(
        "infraErrorDbChart",
        labels,
        [
          {
            label: "DB Pool % [SIM]",
            data: pool,
            borderColor: "#8B5CF6",
            backgroundColor: "rgba(139, 92, 246, 0.14)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
          {
            label: "5xx Error Rate % [SIM]",
            data: err,
            borderColor: "#EF4444",
            backgroundColor: "rgba(239, 68, 68, 0.12)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
        ],
        "%"
      );

      const traj = (prediction && prediction.projected_trajectory) || [];
      upsertLineChart(
        "infraProjectionChart",
        traj.map((p) => p.horizon),
        [
          {
            label: "Projected Memory %",
            data: traj.map((p) => p.memory_percent),
            borderColor: "#3B82F6",
            borderDash: [5, 4],
            tension: 0.25,
          },
          {
            label: "Projected CPU %",
            data: traj.map((p) => p.cpu_percent),
            borderColor: "#10B981",
            borderDash: [5, 4],
            tension: 0.25,
          },
        ],
        "Projected %"
      );

      const drift = (detection && detection.drift_series) || [];
      const driftLabels = drift.map((d) => `T${d.tick}`);
      upsertLineChart(
        "driftMemoryChart",
        driftLabels,
        [
          {
            label: "Actual Memory %",
            data: drift.map((d) => d.memory_actual),
            borderColor: "#EF4444",
            backgroundColor: "rgba(239, 68, 68, 0.14)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
          {
            label: "Rolling Baseline %",
            data: drift.map((d) => d.memory_baseline),
            borderColor: "#10B981",
            borderDash: [6, 4],
            tension: 0.1,
            pointRadius: 0,
          },
        ],
        "%"
      );

      upsertLineChart(
        "driftLatencyChart",
        driftLabels,
        [
          {
            label: "Actual Latency (ms)",
            data: drift.map((d) => d.latency_actual),
            borderColor: "#F59E0B",
            backgroundColor: "rgba(245, 158, 11, 0.15)",
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          },
          {
            label: "Rolling Baseline (ms)",
            data: drift.map((d) => d.latency_baseline),
            borderColor: "#3B82F6",
            borderDash: [6, 4],
            tension: 0.1,
            pointRadius: 0,
          },
        ],
        "ms"
      );
    },

    updateSimulationChart(strategies) {
      if (!strategies || !strategies.length) return;
      upsertBarChart(
        "simCompareChart",
        strategies.map((s) => s.name),
        [
          {
            label: "Safety Score",
            data: strategies.map((s) => s.safety_score),
            backgroundColor: "rgba(16, 185, 129, 0.78)",
          },
          {
            label: "Success Prob %",
            data: strategies.map((s) => s.success_probability),
            backgroundColor: "rgba(37, 99, 235, 0.78)",
          },
          {
            label: "Recovery Time (s)",
            data: strategies.map((s) => s.simulated_recovery_time_sec),
            backgroundColor: "rgba(245, 158, 11, 0.75)",
          },
        ],
        "Score / Sec"
      );
    },

    updateAnalyticsCharts(analytics) {
      const series = (analytics && analytics.before_after_series) || [];
      upsertBarChart(
        "analyticsBeforeAfterChart",
        series.map((s) => s.label),
        [
          {
            label: "Error Rate Before (%)",
            data: series.map((s) => s.before_error_rate),
            backgroundColor: "rgba(239, 68, 68, 0.75)",
          },
          {
            label: "Error Rate After (%)",
            data: series.map((s) => s.after_error_rate),
            backgroundColor: "rgba(16, 185, 129, 0.8)",
          },
        ],
        "Error %"
      );

      const dist = (analytics && analytics.strategy_distribution) || {};
      const labels = Object.keys(dist);
      const values = Object.values(dist);
      if (labels.length) {
        upsertDoughnutChart("analyticsStrategyChart", labels, values);
      }
    },
  };
})();
