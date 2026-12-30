import { useRef, useState } from "react";
import {
  Check,
  Loader2,
  MessageSquare,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  normalizeImportedItem,
  parseUploadedCargoFile,
} from "../utils/cargoParser";

const CATEGORIES = [
  "general",
  "textile",
  "machinery",
  "electronics",
  "food",
  "chemical",
];

function isItemIncomplete(item) {
  return (
    item.length_cm === null ||
    item.length_cm <= 0 ||
    item.width_cm === null ||
    item.width_cm <= 0 ||
    item.height_cm === null ||
    item.height_cm <= 0 ||
    item.weight_kg === null ||
    item.weight_kg <= 0 ||
    item.qty === null ||
    item.qty <= 0
  );
}

function formatDim(val) {
  return val === null || val === undefined || val === "" ? "null" : val;
}

export default function InputPanel({
  isOpen,
  scenarios,
  scenariosLoading,
  scenariosError,
  onReloadScenarios,
  activeScenarioId,
  onSelectScenario,
  items,
  onItemsChange,
  onImportContainerType,
  invalidItemIds,
  onOptimize,
  isOptimizing,
  showChatButton = false,
  onOpenChat,
}) {
  const fileInputRef = useRef(null);
  const [editingIndex, setEditingIndex] = useState(null);
  const [draftItem, setDraftItem] = useState(null);
  const [uploadError, setUploadError] = useState("");

  const activeScenario = scenarios.find((s) => s.id === activeScenarioId);
  const totalUnits = items.reduce(
    (sum, item) => sum + (Number.isFinite(item.qty) ? item.qty : 0),
    0
  );

  function startEdit(index) {
    setEditingIndex(index);
    setDraftItem({ ...items[index] });
  }

  function cancelEdit() {
    setEditingIndex(null);
    setDraftItem(null);
  }

  function saveEdit() {
    if (editingIndex === null || !draftItem) return;
    const normalized = normalizeImportedItem(draftItem, editingIndex);
    const next = items.map((item, idx) =>
      idx === editingIndex ? normalized : item
    );
    onItemsChange(next);
    cancelEdit();
  }

  function deleteItem(index) {
    const next = items.filter((_, idx) => idx !== index);
    onItemsChange(next);
    if (editingIndex === index) cancelEdit();
  }

  function addItem() {
    const nextId = `M${String(items.length + 1).padStart(3, "0")}`;
    const newItem = {
      id: nextId,
      name: `Cargo item ${nextId}`,
      qty: 2,
      length_cm: 100,
      width_cm: 100,
      height_cm: 90,
      weight_kg: 300,
      category: "general",
      fragile: false,
      max_stack: 2,
    };
    const nextIndex = items.length;
    onItemsChange([...items, newItem]);
    setEditingIndex(nextIndex);
    setDraftItem({ ...newItem });
  }

  async function handleFileChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploadError("");
    try {
      const text = await file.text();
      const parsed = parseUploadedCargoFile(file.name, text);
      if (parsed.items.length === 0) {
        throw new Error("Uploaded file contains no cargo items.");
      }
      onItemsChange(parsed.items);
      if (parsed.containerType && onImportContainerType) {
        onImportContainerType(parsed.containerType);
      }
      cancelEdit();
    } catch (err) {
      setUploadError(err.message || "Failed to parse cargo file.");
    }
  }

  return (
    <aside
      className={`drawer drawer--left glass-drawer ${
        isOpen ? "" : "drawer--collapsed-left"
      }`}
      aria-label="Cargo input drawer"
      aria-hidden={!isOpen}
    >
      <div className="drawer-header">
        <h2 className="drawer-title">Cargo list</h2>
        <span className="drawer-meta mono">
          {items.length} SKU · {totalUnits}u
        </span>
      </div>

      {/* Scenarios */}
      <div className="drawer-section">
        <div className="drawer-section-head">
          <span className="section-label">Scenarios</span>
          {scenariosError && (
            <button
              type="button"
              className="text-btn"
              onClick={onReloadScenarios}
              disabled={scenariosLoading}
            >
              <RefreshCw size={12} strokeWidth={1.6} />
              <span>Retry</span>
            </button>
          )}
        </div>

        <div className="scenario-segmented" role="group" aria-label="Test scenarios">
          {scenariosLoading && scenarios.length === 0 ? (
            <span
              className="scenario-desc"
              style={{ gridColumn: "1 / -1", textAlign: "center", margin: 4 }}
            >
              Loading...
            </span>
          ) : (
            scenarios.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                className={`scenario-btn ${
                  activeScenarioId === scenario.id ? "scenario-btn--active" : ""
                }`}
                onClick={() => {
                  cancelEdit();
                  setUploadError("");
                  onSelectScenario(scenario);
                }}
                disabled={isOptimizing}
                title={scenario.name}
              >
                {scenario.id}
              </button>
            ))
          )}
        </div>

        {activeScenario && (
          <p className="scenario-desc">{activeScenario.name}</p>
        )}
        {scenariosError && <p className="inline-note">{scenariosError}</p>}
      </div>

      {/* Quiet actions */}
      <div className="drawer-section" style={{ padding: "6px 10px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv"
            hidden
            onChange={handleFileChange}
          />
          <button
            type="button"
            className="text-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isOptimizing}
          >
            <Upload size={12} strokeWidth={1.6} />
            <span>Import file</span>
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={addItem}
            disabled={isOptimizing}
          >
            <Plus size={12} strokeWidth={1.6} />
            <span>Add item</span>
          </button>
        </div>
        {uploadError && (
          <p className="inline-note" style={{ padding: "0 4px" }}>
            {uploadError}
          </p>
        )}
      </div>

      {/* Borderless flat item list */}
      <div className="drawer-scroll">
        {items.length === 0 ? (
          <div className="empty-state">
            <span>Select a scenario or import JSON / CSV cargo data.</span>
          </div>
        ) : (
          <div className="item-list">
            {items.map((item, index) => {
              const isEditing = editingIndex === index && draftItem;
              const isFlagged =
                invalidItemIds.has(item.id) || isItemIncomplete(item);

              return (
                <div
                  key={`${item.id}-${index}`}
                  className={`item-row ${isFlagged ? "item-row--invalid" : ""}`}
                >
                  {isEditing ? (
                    <div className="edit-form">
                      <div className="edit-grid">
                        <div className="form-field">
                          <label>ID</label>
                          <input
                            className="input mono"
                            value={draftItem.id ?? ""}
                            onChange={(e) =>
                              setDraftItem({ ...draftItem, id: e.target.value })
                            }
                          />
                        </div>
                        <div className="form-field">
                          <label>Qty</label>
                          <input
                            type="number"
                            className="input mono"
                            value={draftItem.qty ?? ""}
                            onChange={(e) =>
                              setDraftItem({ ...draftItem, qty: e.target.value })
                            }
                          />
                        </div>
                      </div>

                      <div className="form-field">
                        <label>Name</label>
                        <input
                          className="input"
                          value={draftItem.name ?? ""}
                          onChange={(e) =>
                            setDraftItem({ ...draftItem, name: e.target.value })
                          }
                        />
                      </div>

                      <div className="edit-grid--3">
                        <div className="form-field">
                          <label>L (cm)</label>
                          <input
                            type="number"
                            className="input mono"
                            placeholder="null"
                            value={draftItem.length_cm ?? ""}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                length_cm: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="form-field">
                          <label>W (cm)</label>
                          <input
                            type="number"
                            className="input mono"
                            placeholder="null"
                            value={draftItem.width_cm ?? ""}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                width_cm: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="form-field">
                          <label>H (cm)</label>
                          <input
                            type="number"
                            className="input mono"
                            placeholder="null"
                            value={draftItem.height_cm ?? ""}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                height_cm: e.target.value,
                              })
                            }
                          />
                        </div>
                      </div>

                      <div className="edit-grid--3">
                        <div className="form-field">
                          <label>kg</label>
                          <input
                            type="number"
                            className="input mono"
                            value={draftItem.weight_kg ?? ""}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                weight_kg: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="form-field">
                          <label>Stack</label>
                          <input
                            type="number"
                            className="input mono"
                            min="0"
                            value={draftItem.max_stack ?? 0}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                max_stack: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="form-field">
                          <label>Type</label>
                          <select
                            className="input"
                            value={draftItem.category || "general"}
                            onChange={(e) =>
                              setDraftItem({
                                ...draftItem,
                                category: e.target.value,
                              })
                            }
                          >
                            {CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={Boolean(draftItem.fragile)}
                          onChange={(e) =>
                            setDraftItem({
                              ...draftItem,
                              fragile: e.target.checked,
                            })
                          }
                        />
                        <span>Fragile item</span>
                      </label>

                      <div className="btn-row">
                        <button
                          type="button"
                          className="btn btn--sm btn--run"
                          style={{ flex: 1 }}
                          onClick={saveEdit}
                        >
                          <Check size={12} strokeWidth={1.7} />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={cancelEdit}
                        >
                          <X size={12} strokeWidth={1.7} />
                          <span>Cancel</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="item-row-top">
                        <div className="item-row-title">
                          <span className="item-id">{item.id}</span>
                          <span className="item-name" title={item.name}>
                            {item.name}
                          </span>
                        </div>
                        <div className="item-row-right">
                          <span className="item-qty">×{item.qty}</span>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => startEdit(index)}
                            disabled={isOptimizing}
                            title="Edit item"
                            aria-label={`Edit ${item.id}`}
                          >
                            <Pencil size={12} strokeWidth={1.5} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn--danger"
                            onClick={() => deleteItem(index)}
                            disabled={isOptimizing}
                            title="Delete item"
                            aria-label={`Delete ${item.id}`}
                          >
                            <Trash2 size={12} strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>

                      <div className="item-row-sub">
                        <span className="mono">
                          <span
                            className={
                              !item.length_cm || item.length_cm <= 0
                                ? "item-missing"
                                : ""
                            }
                          >
                            {formatDim(item.length_cm)}
                          </span>
                          ×
                          <span
                            className={
                              !item.width_cm || item.width_cm <= 0
                                ? "item-missing"
                                : ""
                            }
                          >
                            {formatDim(item.width_cm)}
                          </span>
                          ×
                          <span
                            className={
                              !item.height_cm || item.height_cm <= 0
                                ? "item-missing"
                                : ""
                            }
                          >
                            {formatDim(item.height_cm)}
                          </span>
                        </span>
                        <span className="item-sep">·</span>
                        <span
                          className={`mono ${
                            !item.weight_kg || item.weight_kg <= 0
                              ? "item-missing"
                              : ""
                          }`}
                        >
                          {formatDim(item.weight_kg)} kg
                        </span>
                        <span className="item-sep">·</span>
                        <span style={{ color: "var(--text-muted)" }}>
                          {item.category || "general"}
                        </span>
                        {item.fragile && (
                          <>
                            <span className="item-sep">·</span>
                            <span className="item-flag">
                              <span className="status-dot status-dot--warning" />
                              <span>Fragile</span>
                            </span>
                          </>
                        )}
                        {isFlagged && (
                          <>
                            <span className="item-sep">·</span>
                            <span className="item-flag item-flag--danger">
                              <span className="status-dot status-dot--danger" />
                              <span>Missing</span>
                            </span>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Primary Analyze CTA */}
      <div className="drawer-footer drawer-footer--row">
        <button
          type="button"
          className="btn btn--run"
          style={{ flex: 1 }}
          onClick={onOptimize}
          disabled={isOptimizing || items.length === 0}
        >
          {isOptimizing ? (
            <>
              <Loader2 size={14} strokeWidth={1.7} className="spin" />
              <span>Analyzing...</span>
            </>
          ) : (
            <>
              <Play size={12} strokeWidth={1.8} className="btn--run-icon" />
              <span>Analyze &amp; Optimize</span>
            </>
          )}
        </button>
        {showChatButton && onOpenChat && (
          <button
            type="button"
            className="btn btn--outline drawer-chat-btn"
            onClick={onOpenChat}
            title="Buka Agent Chat"
            aria-label="Buka Agent Chat"
          >
            <MessageSquare size={13} strokeWidth={1.6} />
            <span>Chat</span>
          </button>
        )}
      </div>
    </aside>
  );
}
