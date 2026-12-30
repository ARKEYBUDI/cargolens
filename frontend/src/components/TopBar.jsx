import { Box, Plus } from "lucide-react";
import { CONTAINER_SPECS, VALID_CONTAINER_TYPES } from "../services/api";

const STATUS_META = {
  draft: { label: "Draft", tone: "neutral" },
  awaiting_human_approval: { label: "Awaiting Approval", tone: "warning" },
  validation_failed: { label: "Validation Failed", tone: "danger" },
  approved: { label: "Approved", tone: "safe" },
  rejected: { label: "Rejected", tone: "danger" },
};

export default function TopBar({
  containerType,
  onContainerTypeChange,
  plan,
  onNewPlan,
  disabled,
}) {
  const statusKey = plan?.status || "draft";
  const statusInfo = STATUS_META[statusKey] || STATUS_META.draft;
  const activeSpec =
    CONTAINER_SPECS[containerType] || CONTAINER_SPECS["20GP"];

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <span className="brand-icon-box" aria-hidden="true">
            <Box size={16} strokeWidth={2} />
          </span>
          <span className="brand-wordmark">CargoLens</span>
        </div>

        <span className="topbar-sep" aria-hidden="true" />

        <div className="container-select-wrap">
          <select
            id="container-type-select"
            className="container-pill-select mono"
            value={containerType}
            onChange={(e) => onContainerTypeChange(e.target.value)}
            disabled={disabled}
            aria-label="Container type"
          >
            {VALID_CONTAINER_TYPES.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </div>

        <span className="spec-summary mono">
          {activeSpec.length_m.toFixed(2)}×{activeSpec.width_m.toFixed(2)}×
          {activeSpec.height_m.toFixed(2)} m ·{" "}
          {activeSpec.max_payload_kg.toLocaleString("en-US")} kg
        </span>
      </div>

      <div className="topbar-right">
        {plan?.plan_id && (
          <span className="plan-id-pill mono" title="Active plan ID">
            {plan.plan_id}
          </span>
        )}
        <span className={`status-pill status-pill--${statusInfo.tone}`}>
          <span className="status-pill-dot" aria-hidden="true" />
          <span>{statusInfo.label}</span>
        </span>
        {onNewPlan && (
          <button
            type="button"
            className="new-plan-pill"
            onClick={onNewPlan}
            disabled={disabled}
            title="Mulai rencana baru dari kosong"
            aria-label="New Plan"
          >
            <Plus size={13} strokeWidth={2.4} />
            <span className="new-plan-label-full">New Plan</span>
            <span className="new-plan-label-short">New</span>
          </button>
        )}
      </div>
    </header>
  );
}
