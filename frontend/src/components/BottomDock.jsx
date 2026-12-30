import { useEffect, useState } from "react";
import { Check, Loader2, MessageSquare, Play, SlidersHorizontal, X } from "lucide-react";
import { VALID_CONTAINER_TYPES } from "../services/api";

export default function BottomDock({
  plan,
  containerType,
  isBusy,
  itemsCount = 0,
  isMobile = false,
  onOptimize,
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
    <div className={isMobile ? "mobile-action-wrap" : "desktop-action-wrap"}>
      {/* Override Popover */}
      {popover === "override" && canOverride && (
        <div
          className="action-popover"
          role="dialog"
          aria-label="Override plan parameters"
        >
          <div className="action-popover-head">
            <span className="section-heading">Override / Adjust Plan</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover(null)}
              aria-label="Close override dialog"
            >
              <X size={14} strokeWidth={1.8} />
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
            <span>Place fragile items on top</span>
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
            className="btn btn--pill btn--dark btn--block"
            onClick={handleApplyRevision}
            disabled={isBusy}
          >
            {isBusy ? (
              <Loader2 size={14} strokeWidth={2} className="spin" />
            ) : (
              <Check size={14} strokeWidth={2} />
            )}
            <span>Apply Revision</span>
          </button>
        </div>
      )}

      {/* Decision Note Popover */}
      {popover === "note" && hasPlan && !isFinal && (
        <div
          className="action-popover"
          role="dialog"
          aria-label="Decision note"
        >
          <div className="action-popover-head">
            <span className="section-heading">Decision Note</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setPopover(null)}
              aria-label="Close note dialog"
            >
              <X size={14} strokeWidth={1.8} />
            </button>
          </div>
          <textarea
            className="textarea"
            placeholder="Catatan singkat untuk jejak keputusan Human-in-the-Loop..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={isBusy}
            autoFocus
          />
        </div>
      )}

      {/* Mobile Sticky Bottom Action Bar */}
      {isMobile ? (
        <div className="mobile-sticky-bar" role="toolbar" aria-label="Mobile action bar">
          {!hasPlan || status === "validation_failed" ? (
            <>
              <button
                type="button"
                className="btn btn--pill btn--olive"
                style={{ flex: 1 }}
                onClick={onOptimize}
                disabled={isBusy || itemsCount === 0}
              >
                {isBusy ? (
                  <>
                    <Loader2 size={14} strokeWidth={2} className="spin" />
                    <span>Analyzing...</span>
                  </>
                ) : (
                  <>
                    <Play size={13} strokeWidth={2.2} />
                    <span>Analyze &amp; Optimize</span>
                  </>
                )}
              </button>
              {status === "validation_failed" && (
                <button
                  type="button"
                  className="btn btn--pill btn--reject-dark"
                  onClick={() => onDecision("reject", note)}
                  disabled={!canReject}
                >
                  Reject
                </button>
              )}
            </>
          ) : isFinal ? (
            <>
              <span className={`status-pill status-pill--${status === "approved" ? "safe" : "danger"}`}>
                {status === "approved" ? "Approved" : "Rejected"}
              </span>
              <button
                type="button"
                className="btn btn--pill btn--olive"
                style={{ flex: 1 }}
                onClick={onOptimize}
                disabled={isBusy || itemsCount === 0}
              >
                Re-Analyze
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`mobile-note-btn ${popover === "note" ? "is-active" : ""}`}
                onClick={() => setPopover((prev) => (prev === "note" ? null : "note"))}
                disabled={isBusy}
                aria-label="Add decision note"
              >
                <MessageSquare size={15} strokeWidth={1.8} />
              </button>
              <button
                type="button"
                className="btn btn--pill btn--olive"
                style={{ flex: 1 }}
                onClick={() => onDecision("approve", note)}
                disabled={!canApprove}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn--pill btn--override-dark"
                onClick={() =>
                  setPopover((prev) => (prev === "override" ? null : "override"))
                }
                disabled={!canOverride}
              >
                Override
              </button>
              <button
                type="button"
                className="btn btn--pill btn--reject-dark"
                onClick={() => onDecision("reject", note)}
                disabled={!canReject}
              >
                Reject
              </button>
            </>
          )}
        </div>
      ) : (
        /* Desktop Action Dock beneath 3D Stage */
        <div className="desktop-action-dock" role="toolbar" aria-label="Approval controls">
          <button
            type="button"
            className={`note-pill-btn ${popover === "note" ? "is-active" : ""}`}
            onClick={() => setPopover((prev) => (prev === "note" ? null : "note"))}
            disabled={!hasPlan || isFinal || isBusy}
            title={note ? `Note: ${note}` : "Tambah catatan keputusan"}
            aria-label="Add decision note"
          >
            <MessageSquare size={14} strokeWidth={1.8} />
            <span>{note ? "Note (1)" : "Note"}</span>
          </button>

          <div className="dock-actions-right">
            <button
              type="button"
              className="btn btn--pill btn--olive"
              onClick={() => onDecision("approve", note)}
              disabled={!canApprove}
              title={
                status === "validation_failed"
                  ? "Rencana dengan validation_failed tidak dapat di-approve"
                  : "Approve optimization plan"
              }
            >
              <Check size={14} strokeWidth={2.2} />
              <span>Approve Plan</span>
            </button>

            <button
              type="button"
              className="btn btn--pill btn--override"
              onClick={() =>
                setPopover((prev) => (prev === "override" ? null : "override"))
              }
              disabled={!canOverride}
            >
              <SlidersHorizontal size={13} strokeWidth={1.8} />
              <span>Override / Adjust</span>
            </button>

            <button
              type="button"
              className="btn btn--pill btn--reject"
              onClick={() => onDecision("reject", note)}
              disabled={!canReject}
            >
              Reject
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
