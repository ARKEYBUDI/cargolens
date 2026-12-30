import { useEffect, useState } from "react";
import { Check, Loader2, MessageSquare, X } from "lucide-react";
import { VALID_CONTAINER_TYPES } from "../services/api";

export default function BottomDock({
  plan,
  containerType,
  isBusy,
  onCameraView,
  onRevise,
  onDecision,
}) {
  const [popover, setPopover] = useState(null); // null | "override" | "note"
  const [note, setNote] = useState("");
  const [reviseContainer, setReviseContainer] = useState(containerType);
  const [fragileOnTop, setFragileOnTop] = useState(false);
  const [forbidRotation, setForbidRotation] = useState(false);
  const [rearClearanceM, setRearClearanceM] = useState("");

  useEffect(() => {
    setReviseContainer(plan?.container_spec?.type || containerType);
    setPopover(null);
    setNote("");
    setFragileOnTop(false);
    setForbidRotation(false);
    setRearClearanceM("");
  }, [plan?.plan_id, plan?.container_spec?.type, containerType]);

  const status = plan?.status || "draft";
  const spec = plan?.container_spec;
  const hasPlan = Boolean(plan?.plan_id);
  const isFinal = status === "approved" || status === "rejected";

  const canApprove = hasPlan && status === "awaiting_human_approval" && !isBusy;
  const canOverride = hasPlan && !isFinal && !isBusy;
  const canReject = hasPlan && !isFinal && !isBusy;

  function handleApplyRevision() {
    if (!plan?.plan_id) return;
    const ruleOverrides = {};
    if (fragileOnTop) ruleOverrides.fragile_on_top = true;
    if (forbidRotation) ruleOverrides.forbid_rotation = true;

    const clearance = Number(rearClearanceM);
    if (
      rearClearanceM.trim() !== "" &&
      Number.isFinite(clearance) &&
      clearance > 0 &&
      spec
    ) {
      const xMin = Math.max(0, spec.length_m - clearance);
      ruleOverrides.locked_zone = {
        x_min: Number(xMin.toFixed(3)),
        x_max: spec.length_m,
        z_min: 0,
        z_max: spec.width_m,
      };
    }

    const newType =
      reviseContainer !== plan.container_spec?.type
        ? reviseContainer
        : undefined;
    if (!newType && Object.keys(ruleOverrides).length === 0) {
      ruleOverrides.fragile_on_top = fragileOnTop;
      ruleOverrides.forbid_rotation = forbidRotation;
    }

    onRevise({
      plan_id: plan.plan_id,
      new_container_type: newType,
      rule_overrides: ruleOverrides,
    });
    setPopover(null);
  }

  return (
    <div className="bottom-dock-wrap">
      {/* Override Popover */}
      {popover === "override" && canOverride && (
        <div className="dock-popover glass-pill" role="dialog" aria-label="Override parameters">
          <div className="dock-popover-head">
            <span className="section-label">Override plan</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover(null)}
              aria-label="Close override popover"
            >
              <X size={13} strokeWidth={1.6} />
            </button>
          </div>

          <div className="edit-grid">
            <div className="form-field">
              <label>Container</label>
              <select
                className="input mono"
                value={reviseContainer}
                onChange={(e) => setReviseContainer(e.target.value)}
              >
                {VALID_CONTAINER_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>Clearance (m)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                className="input mono"
                placeholder="Optional"
                value={rearClearanceM}
                onChange={(e) => setRearClearanceM(e.target.value)}
              />
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={fragileOnTop}
              onChange={(e) => setFragileOnTop(e.target.checked)}
            />
            <span>Enforce fragile items on top</span>
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={forbidRotation}
              onChange={(e) => setForbidRotation(e.target.checked)}
            />
            <span>Forbid horizontal rotation</span>
          </label>

          <button
            type="button"
            className="btn btn--sm btn--run btn--block"
            onClick={handleApplyRevision}
            disabled={isBusy}
          >
            {isBusy ? (
              <Loader2 size={13} strokeWidth={1.7} className="spin" />
            ) : (
              <Check size={13} strokeWidth={1.7} />
            )}
            <span>Apply revision</span>
          </button>
        </div>
      )}

      {/* Decision Note Popover */}
      {popover === "note" && hasPlan && !isFinal && (
        <div className="dock-popover glass-pill" role="dialog" aria-label="Decision note">
          <div className="dock-popover-head">
            <span className="section-label">Decision note</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover(null)}
              aria-label="Close note popover"
            >
              <X size={13} strokeWidth={1.6} />
            </button>
          </div>
          <textarea
            className="textarea"
            placeholder="Optional note for Human-in-the-Loop audit trail..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={isBusy}
            autoFocus
          />
        </div>
      )}

      {/* Single-Row Floating Bottom Dock */}
      <div className="bottom-dock glass-pill" role="toolbar" aria-label="Camera and approval controls">
        <div className="dock-group">
          <button
            type="button"
            className="dock-cam-btn"
            onClick={() => onCameraView("reset")}
            title="Reset isometric view"
          >
            Reset
          </button>
          <button
            type="button"
            className="dock-cam-btn"
            onClick={() => onCameraView("side")}
            title="Side view"
          >
            Side
          </button>
          <button
            type="button"
            className="dock-cam-btn"
            onClick={() => onCameraView("top")}
            title="Top view"
          >
            Top
          </button>
        </div>

        <span className="pill-divider" aria-hidden="true" />

        <div className="dock-group">
          <button
            type="button"
            className={`icon-btn icon-btn--round ${
              popover === "note" ? "icon-btn--active" : ""
            }`}
            onClick={() =>
              setPopover((prev) => (prev === "note" ? null : "note"))
            }
            disabled={!hasPlan || isFinal || isBusy}
            title={note ? `Note: ${note}` : "Add decision note"}
            aria-label="Add decision note"
          >
            <MessageSquare size={14} strokeWidth={1.6} />
          </button>

          <button
            type="button"
            className="btn btn--pill btn--approve"
            onClick={() => onDecision("approve", note)}
            disabled={!canApprove}
            title={
              status === "validation_failed"
                ? "Cannot approve a plan that failed validation"
                : "Approve optimization plan"
            }
          >
            Approve Plan
          </button>

          <button
            type="button"
            className="btn btn--pill btn--outline"
            onClick={() =>
              setPopover((prev) => (prev === "override" ? null : "override"))
            }
            disabled={!canOverride}
          >
            Override
          </button>

          <button
            type="button"
            className="btn btn--pill btn--ghost-danger"
            onClick={() => onDecision("reject", note)}
            disabled={!canReject}
          >
            Reject
          </button>
        </div>
      </div>
    </div>
  );
}
