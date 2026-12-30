import { FolderInput, History, RefreshCw } from "lucide-react";

const STATUS_META = {
  awaiting_human_approval: { label: "Awaiting Approval", tone: "warning" },
  validation_failed: { label: "Validation Failed", tone: "danger" },
  approved: { label: "Approved", tone: "safe" },
  rejected: { label: "Rejected", tone: "danger" },
};

function formatDate(iso) {
  if (!iso) return "-";
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return dt.toLocaleString("id-ID", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

export default function HistoryPanel({
  plans,
  plansLoading,
  plansError,
  onReloadPlans,
  onLoadPlan,
  scenarios,
  scenariosLoading,
  scenariosError,
  onReloadScenarios,
  onLoadScenario,
  disabled,
  embedded = false,
}) {
  const content = (
    <div className="history-scroll card-scroll">
      {/* Section 1: Recent Plans (Supabase) */}
      <div className="history-section">
        <div className="history-section-head">
          <div className="history-title-group">
            <History size={14} strokeWidth={1.9} />
            <span className="section-heading">Recent Plans (Supabase)</span>
          </div>
          <div className="history-head-right">
            <span className="count-pill mono">{plans.length}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={onReloadPlans}
              disabled={plansLoading}
              title="Refresh recent plans"
              aria-label="Refresh recent plans"
            >
              <RefreshCw
                size={13}
                strokeWidth={1.8}
                className={plansLoading ? "spin" : ""}
              />
            </button>
          </div>
        </div>

        {plansError && <p className="inline-note">{plansError}</p>}

        {plansLoading && plans.length === 0 ? (
          <div className="history-empty">Memuat riwayat rencana...</div>
        ) : plans.length === 0 ? (
          <div className="history-empty">
            Belum ada rencana tersimpan di database.
          </div>
        ) : (
          <div className="history-list">
            {plans.map((plan) => {
              const st = STATUS_META[plan.status] || {
                label: plan.status || "Draft",
                tone: "neutral",
              };
              const ctype = plan.container_spec?.type || "-";
              const itemsCount = Array.isArray(plan.items)
                ? plan.items.length
                : 0;
              const unitsCount = Array.isArray(plan.items)
                ? plan.items.reduce(
                    (s, it) => s + (Number.isFinite(it.qty) ? it.qty : 0),
                    0
                  )
                : plan.placements?.length || 0;

              return (
                <article key={plan.plan_id} className="history-card">
                  <div className="history-card-head">
                    <span className="mono history-plan-id">{plan.plan_id}</span>
                    <span className={`status-pill status-pill--${st.tone}`}>
                      {st.label}
                    </span>
                  </div>

                  <div className="history-card-meta">
                    <span className="container-chip mono">{ctype}</span>
                    <span className="mono">
                      {itemsCount > 0
                        ? `${itemsCount} SKU · ${unitsCount}u`
                        : `${plan.placements?.length || 0} placed`}
                    </span>
                    <span className="history-date mono">
                      {formatDate(plan.created_at)}
                    </span>
                  </div>

                  <div className="history-card-actions">
                    <button
                      type="button"
                      className="btn btn--pill btn--dark history-load-btn"
                      onClick={() => onLoadPlan(plan)}
                      disabled={disabled}
                    >
                      <FolderInput size={12} strokeWidth={2} />
                      <span>Load</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Section 2: Saved Scenarios / Simulasi (S01-S05) */}
      <div className="history-section">
        <div className="history-section-head">
          <span className="section-heading">Saved Scenarios (S01–S05)</span>
          <div className="history-head-right">
            <span className="count-pill mono">{scenarios.length}</span>
            {scenariosError && (
              <button
                type="button"
                className="icon-btn"
                onClick={onReloadScenarios}
                disabled={scenariosLoading}
                aria-label="Retry scenarios"
              >
                <RefreshCw size={13} strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>

        {scenariosError && <p className="inline-note">{scenariosError}</p>}

        {scenariosLoading && scenarios.length === 0 ? (
          <div className="history-empty">Memuat skenario uji...</div>
        ) : scenarios.length === 0 ? (
          <div className="history-empty">Tidak ada skenario simulasi.</div>
        ) : (
          <div className="history-list">
            {scenarios.map((scenario) => (
              <article key={scenario.id} className="history-card">
                <div className="history-card-head">
                  <div className="history-scenario-title-wrap">
                    <span className="scenario-id-chip mono">{scenario.id}</span>
                    <span className="history-scenario-name">{scenario.name}</span>
                  </div>
                  <span className="container-chip mono">
                    {scenario.container_type || "20GP"}
                  </span>
                </div>

                {scenario.description && (
                  <p className="history-scenario-desc">{scenario.description}</p>
                )}

                <div className="history-card-actions">
                  <span className="mono history-scenario-count">
                    {scenario.items?.length || 0} SKU siap pakai
                  </span>
                  <button
                    type="button"
                    className="btn btn--pill btn--olive history-load-btn"
                    onClick={() => onLoadScenario(scenario)}
                    disabled={disabled}
                  >
                    <span>Load to Workspace</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <section className="bento-card history-card-shell" aria-label="History and scenarios panel">
      <div className="card-head">
        <div>
          <h2 className="card-title">History</h2>
          <p className="card-sub">Riwayat Supabase &amp; skenario uji S01–S05</p>
        </div>
      </div>
      {content}
    </section>
  );
}
