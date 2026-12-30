import { Activity, AlertTriangle, Clock, ShieldCheck } from "lucide-react";

function formatDuration(ms) {
  if (typeof ms !== "number" || Number.isNaN(ms)) return null;
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

function getToneFromPct(pct) {
  if (pct > 100) return "danger";
  if (pct >= 85) return "warning";
  return "olive";
}

function getStatusPillTone(status) {
  if (status === "ok" || status === "safe") return "safe";
  if (status === "warning") return "warning";
  if (status === "error" || status === "danger") return "danger";
  return "neutral";
}

export default function InspectorPanel({
  plan,
  totalUnitsRequested,
  activeTab,
  onTabChange,
  mobileView = null,
}) {
  const effectiveTab = mobileView || activeTab;
  const traceList = plan?.agent_trace || [];
  const riskReport = plan?.risk_report || [];
  const metrics = plan?.metrics;
  const spec = plan?.container_spec;
  const status = plan?.status || "draft";
  const hasPlan = Boolean(plan?.plan_id);
  const isFinal = status === "approved" || status === "rejected";
  const durationLabel = formatDuration(plan?.duration_ms);

  const placedCount = plan?.placements?.length ?? 0;
  const volumePct = metrics?.volume_pct ?? 0;
  const payloadPct = metrics?.payload_pct ?? 0;
  const weightKg = metrics?.weight_kg ?? 0;
  const cog = metrics?.cog || { x: 0, y: 0, z: 0 };

  // Compute Front/Rear and Left/Right weight distribution ratios from CoG
  const lenM = spec?.length_m || 1;
  const widM = spec?.width_m || 1;
  const rearPct =
    placedCount > 0 ? Math.max(0, Math.min(100, (cog.x / lenM) * 100)) : 50;
  const frontPct = 100 - rearPct;
  const rightPct =
    placedCount > 0 ? Math.max(0, Math.min(100, (cog.z / widM) * 100)) : 50;
  const leftPct = 100 - rightPct;

  const placedTone =
    totalUnitsRequested > 0 && placedCount < totalUnitsRequested
      ? "warning"
      : "olive";

  return (
    <section
      className="bento-card inspector-card"
      aria-label="Metrics and agent trace inspector"
    >
      {/* Desktop Segmented Pill Tabs (hidden on mobile where top nav controls view) */}
      {!mobileView && (
        <div className="inspector-tabs-wrap">
          <div className="segmented-tabs" role="tablist" aria-label="Inspector tabs">
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "metrics"}
              className={`seg-tab ${
                effectiveTab === "metrics" ? "seg-tab--active" : ""
              }`}
              onClick={() => onTabChange("metrics")}
            >
              <Activity size={13} strokeWidth={1.8} />
              <span>Risk &amp; Metrics</span>
              {riskReport.length > 0 && (
                <span className="seg-tab-badge mono">{riskReport.length}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={effectiveTab === "trace"}
              className={`seg-tab ${
                effectiveTab === "trace" ? "seg-tab--active" : ""
              }`}
              onClick={() => onTabChange("trace")}
            >
              <Clock size={13} strokeWidth={1.8} />
              <span>Agent Trace</span>
              {traceList.length > 0 && (
                <span className="seg-tab-badge mono">{traceList.length}</span>
              )}
            </button>
          </div>
        </div>
      )}

      <div className="card-scroll inspector-body">
        {!hasPlan ? (
          <div className="empty-state">
            <span className="empty-icon-box" aria-hidden="true">
              <ShieldCheck size={18} strokeWidth={1.7} />
            </span>
            <span>
              Jalankan <strong>Analyze &amp; Optimize</strong> untuk melihat KPI
              kapasitas, analisis CoG, temuan risiko, dan jejak AI Agent.
            </span>
          </div>
        ) : effectiveTab === "metrics" ? (
          <div className="metrics-stack">
            {/* 3 Olive Bento KPI Cards */}
            <div className="kpi-trio">
              <div className={`kpi-tile kpi-tile--${placedTone}`}>
                <span className="kpi-label">Placed</span>
                <div className="kpi-value">
                  {placedCount}
                  {totalUnitsRequested > 0 && (
                    <span className="kpi-denom">/{totalUnitsRequested}</span>
                  )}
                </div>
                <span className="kpi-sub mono">{spec?.type || "-"}</span>
              </div>

              <div className={`kpi-tile kpi-tile--${getToneFromPct(volumePct)}`}>
                <span className="kpi-label">Volume</span>
                <div className="kpi-value">
                  {volumePct.toFixed(0)}
                  <span className="kpi-unit">%</span>
                </div>
                <span className="kpi-sub mono">
                  {spec ? `${spec.volume_m3.toFixed(1)} m³` : "-"}
                </span>
              </div>

              <div className={`kpi-tile kpi-tile--${getToneFromPct(payloadPct)}`}>
                <span className="kpi-label">Payload</span>
                <div className="kpi-value">
                  {payloadPct.toFixed(0)}
                  <span className="kpi-unit">%</span>
                </div>
                <span className="kpi-sub mono">
                  {Math.round(weightKg).toLocaleString("en-US")} kg
                </span>
              </div>
            </div>

            {/* Dark Charcoal Highlight Card: CoG + Recommendation */}
            <div className="dark-highlight-card">
              <div className="dark-card-head">
                <div>
                  <span className="dark-card-kicker">Center of Gravity</span>
                  <div className="dark-card-coords mono">
                    ({cog.x.toFixed(2)}, {cog.y.toFixed(2)}, {cog.z.toFixed(2)}) m
                  </div>
                </div>
                {durationLabel && (
                  <span className="dark-duration-pill mono" title="Execution time">
                    <Clock size={11} strokeWidth={1.9} />
                    <span>{durationLabel}</span>
                  </span>
                )}
              </div>

              <div className="balance-grid">
                <div className="balance-row">
                  <div className="balance-labels">
                    <span>FRONT</span>
                    <span className="mono">
                      {frontPct.toFixed(0)}% / {rearPct.toFixed(0)}%
                    </span>
                    <span>DOOR</span>
                  </div>
                  <div className="balance-track">
                    <div
                      className="balance-marker"
                      style={{ left: `${rearPct}%` }}
                    />
                    <div className="balance-center-tick" />
                  </div>
                </div>

                <div className="balance-row">
                  <div className="balance-labels">
                    <span>LEFT</span>
                    <span className="mono">
                      {leftPct.toFixed(0)}% / {rightPct.toFixed(0)}%
                    </span>
                    <span>RIGHT</span>
                  </div>
                  <div className="balance-track">
                    <div
                      className="balance-marker"
                      style={{ left: `${rightPct}%` }}
                    />
                    <div className="balance-center-tick" />
                  </div>
                </div>
              </div>

              <div className="dark-card-divider" />

              <div className="dark-rec-block">
                <span className="dark-card-kicker">AI Recommendation</span>
                <p className="dark-rec-text">{plan.recommendation}</p>
              </div>
            </div>

            {/* Risk Findings */}
            <div className="risk-section">
              <div className="risk-section-head">
                <span className="section-heading">Risk Findings</span>
                <span className="count-pill mono">{riskReport.length}</span>
              </div>

              {riskReport.length === 0 ? (
                <div className="risk-card risk-card--safe">
                  <div className="risk-card-head">
                    <span className="risk-icon-circle risk-icon-circle--safe">
                      <ShieldCheck size={13} strokeWidth={2} />
                    </span>
                    <span className="risk-card-title">Optimal Load Plan</span>
                    <span className="status-pill status-pill--safe">Safe</span>
                  </div>
                  <p className="risk-card-detail">
                    Kapasitas, keseimbangan CoG, batas tumpukan, dan kompatibilitas
                    kategori lolos pemeriksaan.
                  </p>
                </div>
              ) : (
                <div className="risk-list">
                  {riskReport.map((entry, idx) => (
                    <div key={`${entry.code}-${idx}`} className="risk-card">
                      <div className="risk-card-head">
                        <span
                          className={`risk-icon-circle risk-icon-circle--${entry.severity}`}
                        >
                          <AlertTriangle size={12} strokeWidth={2} />
                        </span>
                        <span className="risk-card-title">{entry.title}</span>
                        <span
                          className={`status-pill status-pill--${getStatusPillTone(
                            entry.severity
                          )}`}
                        >
                          {entry.severity}
                        </span>
                      </div>
                      <p className="risk-card-detail">{entry.detail}</p>
                      {entry.affected_items?.length > 0 && (
                        <div className="risk-skus mono">
                          {entry.affected_items.join(", ")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="trace-stack">
            {durationLabel && (
              <div className="trace-meta-pill">
                <span>Total Execution Time</span>
                <span className="mono trace-meta-val">{durationLabel}</span>
              </div>
            )}

            <div className="trace-list">
              {traceList.map((entry, idx) => {
                const isHighlight =
                  idx === traceList.length - 1 || entry.tool === "gemini_agent";
                const tone = getStatusPillTone(entry.status);
                return (
                  <div
                    key={`${entry.step}-${entry.tool}`}
                    className={`trace-row ${
                      isHighlight ? "trace-row--dark" : ""
                    }`}
                  >
                    <div className="trace-row-head">
                      <div className="trace-row-title">
                        <span className="trace-step-badge mono">
                          {String(entry.step).padStart(2, "0")}
                        </span>
                        <span className="trace-tool-name" title={entry.tool}>
                          {entry.tool}
                        </span>
                      </div>
                      <span className={`status-pill status-pill--${tone}`}>
                        {entry.status}
                      </span>
                    </div>
                    <p className="trace-row-summary">{entry.summary}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {isFinal && (
        <div
          className={`decision-locked-bar ${
            status === "rejected" ? "decision-locked-bar--rejected" : ""
          }`}
        >
          <div className="decision-locked-top">
            <span>
              Keputusan terkunci: <strong>{status}</strong>
            </span>
            {plan.decided_at && (
              <span className="mono decision-locked-time">{plan.decided_at}</span>
            )}
          </div>
          {plan.note && <div className="decision-locked-note">{plan.note}</div>}
        </div>
      )}
    </section>
  );
}
