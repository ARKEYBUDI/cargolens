function getUtilizationClass(pct) {
  if (pct > 100) return "progress-fill--danger";
  if (pct >= 85) return "progress-fill--warning";
  return "";
}

function getSeverityDotClass(severity) {
  if (severity === "danger") return "status-dot--danger";
  if (severity === "warning") return "status-dot--warning";
  return "status-dot--safe";
}

function getSeverityTextClass(severity) {
  if (severity === "danger") return "status-text--danger";
  if (severity === "warning") return "status-text--warning";
  return "status-text--safe";
}

function formatDuration(ms) {
  if (typeof ms !== "number" || Number.isNaN(ms)) return null;
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} s (${Math.round(ms).toLocaleString("en-US")} ms)`;
  }
  return `${Math.round(ms)} ms`;
}

export default function InspectorPanel({
  isOpen,
  plan,
  activeTab,
  onTabChange,
}) {
  const traceList = plan?.agent_trace || [];
  const riskReport = plan?.risk_report || [];
  const metrics = plan?.metrics;
  const spec = plan?.container_spec;
  const status = plan?.status || "draft";
  const durationLabel = formatDuration(plan?.duration_ms);

  const isFinal = status === "approved" || status === "rejected";
  const hasPlan = Boolean(plan?.plan_id);

  const volumePct = metrics?.volume_pct ?? 0;
  const payloadPct = metrics?.payload_pct ?? 0;
  const weightKg = metrics?.weight_kg ?? 0;
  const cog = metrics?.cog || { x: 0, y: 0, z: 0 };

  return (
    <aside
      className={`drawer drawer--right glass-drawer ${
        isOpen ? "" : "drawer--collapsed-right"
      }`}
      aria-label="Agent trace and risk inspector"
      aria-hidden={!isOpen}
    >
      <div className="tabs-bar" role="tablist" aria-label="Inspector tabs">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "trace"}
          className={`tab-btn ${activeTab === "trace" ? "tab-btn--active" : ""}`}
          onClick={() => onTabChange("trace")}
        >
          <span>Agent Trace</span>
          <span className="tab-count">{traceList.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "metrics"}
          className={`tab-btn ${activeTab === "metrics" ? "tab-btn--active" : ""}`}
          onClick={() => onTabChange("metrics")}
        >
          <span>Risk &amp; Metrics</span>
          <span className="tab-count">{riskReport.length}</span>
        </button>
      </div>

      <div className="drawer-scroll drawer-scroll--padded">
        {!hasPlan ? (
          <div className="empty-state">
            <span>
              Run Analyze &amp; Optimize to inspect the agent timeline, capacity
              metrics, and risk findings.
            </span>
          </div>
        ) : activeTab === "trace" ? (
          <div>
            {durationLabel && (
              <div className="trace-meta-bar">
                <span>Execution time</span>
                <span className="mono">{durationLabel}</span>
              </div>
            )}
            <div className="trace-timeline">
            {traceList.map((entry, idx) => {
              const isLast = idx === traceList.length - 1;
              return (
                <div key={`${entry.step}-${entry.tool}`} className="trace-item">
                  <div className="trace-rail">
                    <span className={`trace-dot trace-dot--${entry.status}`} />
                    {!isLast && <span className="trace-line" />}
                  </div>
                  <div className="trace-body">
                    <div className="trace-head">
                      <div className="trace-title-group">
                        <span className="trace-step">
                          {String(entry.step).padStart(2, "0")}
                        </span>
                        <span className="trace-tool" title={entry.tool}>
                          {entry.tool}
                        </span>
                      </div>
                      <span
                        className={`trace-status-text trace-status-text--${entry.status}`}
                      >
                        {entry.status}
                      </span>
                    </div>
                    <div className="trace-summary">{entry.summary}</div>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        ) : (
          <div>
            <div className="metrics-group">
              <div className="metric-block">
                <div className="metric-label">Volume utilization</div>
                <div className="metric-value">
                  {volumePct.toFixed(1)}
                  <span className="metric-unit">%</span>
                </div>
                <div className="metric-sub">
                  {spec ? `${spec.volume_m3.toFixed(2)} m³ cap` : "-"}
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${getUtilizationClass(volumePct)}`}
                    style={{ width: `${Math.min(volumePct, 100)}%` }}
                  />
                </div>
              </div>

              <div className="metric-block">
                <div className="metric-label">Payload weight</div>
                <div className="metric-value">
                  {Math.round(weightKg).toLocaleString("en-US")}
                  <span className="metric-unit">kg</span>
                </div>
                <div className="metric-sub">
                  {payloadPct.toFixed(1)}% of{" "}
                  {spec ? spec.max_payload_kg.toLocaleString("en-US") : "-"} kg
                </div>
                <div className="progress-track">
                  <div
                    className={`progress-fill ${getUtilizationClass(payloadPct)}`}
                    style={{ width: `${Math.min(payloadPct, 100)}%` }}
                  />
                </div>
              </div>
            </div>

            <div className="cog-row">
              <span className="metric-label" style={{ margin: 0 }}>
                Center of gravity
              </span>
              <div className="cog-values">
                <span>
                  <span className="cog-axis">X</span>
                  {cog.x.toFixed(2)}
                </span>
                <span>
                  <span className="cog-axis">Y</span>
                  {cog.y.toFixed(2)}
                </span>
                <span>
                  <span className="cog-axis">Z</span>
                  {cog.z.toFixed(2)}
                </span>
              </div>
            </div>

            {durationLabel && (
              <div className="cog-row">
                <span className="metric-label" style={{ margin: 0 }}>
                  Execution time
                </span>
                <span className="mono" style={{ fontSize: 11, color: "var(--text-primary)" }}>
                  {durationLabel}
                </span>
              </div>
            )}

            <div className="risk-section">
              <div className="drawer-section-head">
                <span className="section-label">Risk findings</span>
                <span className="drawer-meta mono">{riskReport.length}</span>
              </div>

              {riskReport.length === 0 ? (
                <div className="risk-row">
                  <div className="risk-row-head">
                    <div className="risk-row-title-wrap">
                      <span className="status-dot status-dot--safe" />
                      <span className="risk-title">No conflicts detected</span>
                    </div>
                  </div>
                  <div className="risk-detail">
                    Capacity, CoG balance, stacking limits, and compatibility
                    checks passed.
                  </div>
                </div>
              ) : (
                <div className="risk-list">
                  {riskReport.map((entry, idx) => (
                    <div key={`${entry.code}-${idx}`} className="risk-row">
                      <div className="risk-row-head">
                        <div className="risk-row-title-wrap">
                          <span
                            className={`status-dot ${getSeverityDotClass(entry.severity)}`}
                          />
                          <span className="risk-title">{entry.title}</span>
                        </div>
                        <span
                          className={`trace-status-text ${getSeverityTextClass(entry.severity)}`}
                        >
                          {entry.severity}
                        </span>
                      </div>
                      <div className="risk-detail">{entry.detail}</div>
                      {entry.affected_items?.length > 0 && (
                        <div className="risk-items-line">
                          {entry.affected_items.join(", ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="recommendation-section">
              <span className="section-label">Recommendation</span>
              <p className="recommendation-text">{plan.recommendation}</p>
            </div>
          </div>
        )}
      </div>

      {isFinal && (
        <div
          className={`locked-banner ${
            status === "rejected" ? "locked-banner--rejected" : ""
          }`}
        >
          <div>
            Decision locked: <strong>{status}</strong>
            {plan.decided_at ? (
              <span className="mono" style={{ marginLeft: 6, fontSize: 11 }}>
                {plan.decided_at}
              </span>
            ) : null}
          </div>
          {plan.note && (
            <div style={{ marginTop: 2, color: "var(--text-primary)" }}>
              {plan.note}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
