import { useMemo, useRef, useState } from "react";
import {
  Check,
  Loader2,
  MessageSquare,
  PackagePlus,
  Pencil,
  Play,
  Plus,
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
  containerSpec,
  items,
  onItemsChange,
  onImportContainerType,
  invalidItemIds,
  onOptimize,
  isOptimizing,
  onOpenChat,
  isMobile = false,
  embedded = false,
}) {
  const fileInputRef = useRef(null);
  const [editingIndex, setEditingIndex] = useState(null);
  const [draftItem, setDraftItem] = useState(null);
  const [uploadError, setUploadError] = useState("");

  const summary = useMemo(() => {
    let totalUnits = 0;
    let totalWeightKg = 0;
    let totalVolumeM3 = 0;

    items.forEach((item) => {
      const qty = Number.isFinite(item.qty) && item.qty > 0 ? item.qty : 0;
      totalUnits += qty;
      if (isItemIncomplete(item)) return;
      totalWeightKg += Number(item.weight_kg) * qty;
      totalVolumeM3 +=
        ((Number(item.length_cm) *
          Number(item.width_cm) *
          Number(item.height_cm)) /
          1_000_000) *
        qty;
    });

    const maxPayload = containerSpec?.max_payload_kg || 28100;
    const maxVol = containerSpec?.volume_m3 || 33.13;
    return {
      totalUnits,
      totalWeightKg,
      totalVolumeM3,
      payloadPct: (totalWeightKg / maxPayload) * 100,
      volumePct: (totalVolumeM3 / maxVol) * 100,
    };
  }, [items, containerSpec]);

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
      name: `Barang ${nextId}`,
      qty: 1,
      length_cm: 100,
      width_cm: 100,
      height_cm: 90,
      weight_kg: 250,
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
        throw new Error("File tidak berisi item kargo.");
      }
      onItemsChange(parsed.items);
      if (parsed.containerType && onImportContainerType) {
        onImportContainerType(parsed.containerType);
      }
      cancelEdit();
    } catch (err) {
      setUploadError(err.message || "Gagal membaca file barang.");
    }
  }

  const payloadTone =
    summary.payloadPct > 100
      ? "danger"
      : summary.payloadPct >= 85
        ? "warning"
        : "safe";
  const volumeTone =
    summary.volumePct > 100
      ? "danger"
      : summary.volumePct >= 85
        ? "warning"
        : "safe";

  const body = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.csv"
        hidden
        onChange={handleFileChange}
      />

      {/* Top quick actions only when workspace already has items */}
      {items.length > 0 && (
        <div className="cargo-actions-row">
          <button
            type="button"
            className="mini-pill-btn mini-pill-btn--dark"
            onClick={addItem}
            disabled={isOptimizing}
          >
            <Plus size={13} strokeWidth={2.2} />
            <span>Add Item</span>
          </button>
          <button
            type="button"
            className="mini-pill-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isOptimizing}
          >
            <Upload size={13} strokeWidth={1.8} />
            <span>Import JSON/CSV</span>
          </button>
        </div>
      )}

      {uploadError && <p className="inline-note">{uploadError}</p>}

      {/* Scrollable Item List OR Clean Fresh Workspace Empty State */}
      <div className="card-scroll">
        {items.length === 0 ? (
          <div className="empty-workspace">
            <span className="empty-icon-box empty-icon-box--lg" aria-hidden="true">
              <PackagePlus size={22} strokeWidth={1.8} />
            </span>
            <h3 className="empty-title">Fresh Workspace</h3>
            <p className="empty-desc">
              Tambahkan barang secara manual, unggah file JSON/CSV, atau mulai
              diskusi lewat Agent Chat. Skenario uji tersedia di tab{" "}
              <strong>History</strong>.
            </p>
            <div className="empty-actions">
              <button
                type="button"
                className="btn btn--pill btn--dark btn--block"
                onClick={addItem}
                disabled={isOptimizing}
              >
                <Plus size={14} strokeWidth={2.2} className="play-olive-icon" />
                <span>Add Item</span>
              </button>
              <button
                type="button"
                className="btn btn--pill btn--override btn--block"
                onClick={() => fileInputRef.current?.click()}
                disabled={isOptimizing}
              >
                <Upload size={14} strokeWidth={1.8} />
                <span>Import JSON / CSV</span>
              </button>
              {onOpenChat && (
                <button
                  type="button"
                  className="btn btn--pill btn--olive-tint btn--block"
                  onClick={onOpenChat}
                  disabled={isOptimizing}
                >
                  <MessageSquare size={14} strokeWidth={1.8} />
                  <span>Ask Agent Chat</span>
                </button>
              )}
            </div>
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
                        <label>Nama Barang</label>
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
                          <label>P (cm)</label>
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
                          <label>L (cm)</label>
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
                          <label>T (cm)</label>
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
                          <label>Berat (kg)</label>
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
                          <label>Max Stack</label>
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
                          <label>Kategori</label>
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
                          className="btn btn--pill btn--dark"
                          style={{ flex: 1 }}
                          onClick={saveEdit}
                        >
                          <Check size={13} strokeWidth={2} />
                          <span>Save</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn--pill btn--outline"
                          onClick={cancelEdit}
                        >
                          <X size={13} strokeWidth={1.8} />
                          <span>Cancel</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="item-row-top">
                        <div className="item-row-title">
                          <span className="mono item-id">{item.id}</span>
                          <span className="item-name" title={item.name}>
                            {item.name}
                          </span>
                        </div>
                        <div className="item-row-right">
                          <span className="mono item-qty">×{item.qty}</span>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => startEdit(index)}
                            disabled={isOptimizing}
                            aria-label={`Edit ${item.id}`}
                          >
                            <Pencil size={13} strokeWidth={1.7} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn--danger"
                            onClick={() => deleteItem(index)}
                            disabled={isOptimizing}
                            aria-label={`Delete ${item.id}`}
                          >
                            <Trash2 size={13} strokeWidth={1.7} />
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
                        <span className="item-cat">{item.category || "general"}</span>
                        {item.fragile && (
                          <span className="tag-pill tag-pill--warning">Fragile</span>
                        )}
                        {isFlagged && (
                          <span className="tag-pill tag-pill--danger">Missing</span>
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

      {/* Live Summary Bar BELOW Item List */}
      <div className="live-summary-bar live-summary-bar--trio">
        <div className="live-summary-col">
          <div className="live-summary-head">
            <span>Total SKU</span>
          </div>
          <div className="mono live-summary-val">
            {items.length} <span className="live-summary-sub">({summary.totalUnits}u)</span>
          </div>
        </div>

        <div className="live-summary-divider" aria-hidden="true" />

        <div className="live-summary-col">
          <div className="live-summary-head">
            <span>Berat</span>
            <span className={`mono live-summary-pct live-summary-pct--${payloadTone}`}>
              {summary.payloadPct.toFixed(0)}%
            </span>
          </div>
          <div className="mono live-summary-val">
            {Math.round(summary.totalWeightKg).toLocaleString("en-US")} kg
          </div>
          <div className="mini-track">
            <div
              className={`mini-fill mini-fill--${payloadTone}`}
              style={{ width: `${Math.min(summary.payloadPct, 100)}%` }}
            />
          </div>
        </div>

        <div className="live-summary-divider" aria-hidden="true" />

        <div className="live-summary-col">
          <div className="live-summary-head">
            <span>Volume</span>
            <span className={`mono live-summary-pct live-summary-pct--${volumeTone}`}>
              {summary.volumePct.toFixed(0)}%
            </span>
          </div>
          <div className="mono live-summary-val">
            {summary.totalVolumeM3.toFixed(1)} m³
          </div>
          <div className="mini-track">
            <div
              className={`mini-fill mini-fill--${volumeTone}`}
              style={{ width: `${Math.min(summary.volumePct, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Desktop Footer: Dark Charcoal Analyze Pill + Agent Chat Pill */}
      {!isMobile && (
        <div className="card-footer">
          <button
            type="button"
            className="btn btn--pill btn--dark"
            style={{ flex: 1 }}
            onClick={onOptimize}
            disabled={isOptimizing || items.length === 0}
          >
            {isOptimizing ? (
              <>
                <Loader2 size={14} strokeWidth={2} className="spin" />
                <span>Analyzing...</span>
              </>
            ) : (
              <>
                <Play size={13} strokeWidth={2.2} className="play-olive-icon" />
                <span>Analyze &amp; Optimize</span>
              </>
            )}
          </button>

          {onOpenChat && (
            <button
              type="button"
              className="btn btn--pill btn--outline chat-trigger-btn"
              onClick={onOpenChat}
              title="Buka Agent Chat"
              aria-label="Buka Agent Chat"
            >
              <MessageSquare size={14} strokeWidth={1.8} />
              <span>Chat</span>
            </button>
          )}
        </div>
      )}
    </>
  );

  if (embedded) {
    return body;
  }

  return (
    <section className="bento-card cargo-card" aria-label="Cargo input panel">
      <div className="card-head">
        <div>
          <h2 className="card-title">Cargo Input</h2>
          <p className="card-sub">
            {items.length > 0
              ? `${items.length} SKU · ${summary.totalUnits} unit siap dioptimasi`
              : "Mulai input manual dari awal"}
          </p>
        </div>
      </div>
      {body}
    </section>
  );
}
