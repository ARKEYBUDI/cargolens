import { Box, MessageSquare, Moon, PanelLeft, PanelRight, Sun } from "lucide-react";
import { CONTAINER_SPECS, VALID_CONTAINER_TYPES } from "../services/api";

const STATUS_META = {
  draft: {
    label: "Draft",
    dotClass: "status-dot--muted",
    textClass: "",
  },
  awaiting_human_approval: {
    label: "Awaiting approval",
    dotClass: "status-dot--warning",
    textClass: "status-text--warning",
  },
  validation_failed: {
    label: "Validation failed",
    dotClass: "status-dot--danger",
    textClass: "status-text--danger",
  },
  approved: {
    label: "Approved",
    dotClass: "status-dot--safe",
    textClass: "status-text--safe",
  },
  rejected: {
    label: "Rejected",
    dotClass: "status-dot--danger",
    textClass: "status-text--danger",
  },
};

export default function TopBar({
  containerType,
  onContainerTypeChange,
  plan,
  theme,
  onToggleTheme,
  leftDrawerOpen,
  onToggleLeftDrawer,
  rightDrawerOpen,
  onToggleRightDrawer,
  chatOpen,
  onToggleChat,
  disabled,
}) {
  const statusKey = plan?.status || "draft";
  const statusInfo = STATUS_META[statusKey] || STATUS_META.draft;
  const activeSpec =
    CONTAINER_SPECS[containerType] || CONTAINER_SPECS["20GP"];

  return (
    <>
      {/* Floating Top-Left Pill */}
      <div className="floating-top-left glass-pill">
        <button
          type="button"
          className={`icon-btn icon-btn--round ${
            leftDrawerOpen ? "icon-btn--active" : ""
          }`}
          onClick={onToggleLeftDrawer}
          title={leftDrawerOpen ? "Hide input panel" : "Show input panel"}
          aria-label="Toggle left input panel"
        >
          <PanelLeft size={15} strokeWidth={1.6} />
        </button>

        <button
          type="button"
          className={`icon-btn icon-btn--round ${
            chatOpen ? "icon-btn--active" : ""
          }`}
          onClick={onToggleChat}
          title={chatOpen ? "Hide agent chat" : "Open agent chat"}
          aria-label="Toggle agent chat"
        >
          <MessageSquare size={14} strokeWidth={1.6} />
        </button>

        <span className="pill-divider" aria-hidden="true" />

        <div className="brand">
          <span className="brand-icon" aria-hidden="true">
            <Box size={15} strokeWidth={1.6} />
          </span>
          <span>CargoLens</span>
        </div>

        <span className="pill-divider" aria-hidden="true" />

        <select
          id="container-type-select"
          className="select-pill"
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

        <span className="spec-meta mono">
          {activeSpec.length_m.toFixed(2)}×{activeSpec.width_m.toFixed(2)}×
          {activeSpec.height_m.toFixed(2)} m
        </span>
      </div>

      {/* Floating Top-Right Pill */}
      <div className="floating-top-right glass-pill">
        {plan?.plan_id && (
          <>
            <span className="plan-id-text mono" title="Active plan ID">
              {plan.plan_id}
            </span>
            <span className="pill-divider" aria-hidden="true" />
          </>
        )}

        <span className={`status-indicator ${statusInfo.textClass}`}>
          <span
            className={`status-dot ${statusInfo.dotClass}`}
            aria-hidden="true"
          />
          <span>{statusInfo.label}</span>
        </span>

        <span className="pill-divider" aria-hidden="true" />

        <button
          type="button"
          className="icon-btn icon-btn--round"
          onClick={onToggleTheme}
          title={
            theme === "dark"
              ? "Switch to Soft Light Mode"
              : "Switch to Dark Mode"
          }
          aria-label="Toggle color theme"
        >
          {theme === "dark" ? (
            <Sun size={14} strokeWidth={1.6} />
          ) : (
            <Moon size={14} strokeWidth={1.6} />
          )}
        </button>

        <button
          type="button"
          className={`icon-btn icon-btn--round ${
            rightDrawerOpen ? "icon-btn--active" : ""
          }`}
          onClick={onToggleRightDrawer}
          title={
            rightDrawerOpen ? "Hide inspector panel" : "Show inspector panel"
          }
          aria-label="Toggle right inspector panel"
        >
          <PanelRight size={15} strokeWidth={1.6} />
        </button>
      </div>
    </>
  );
}
