import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Box,
  Loader2,
  Send,
  Upload,
  X,
} from "lucide-react";
import { parseUploadedCargoFile } from "../utils/cargoParser";

function formatMessageText(text) {
  const splitRegex = /(\bPLN-\d{8}-\d+\b|\bS0[1-5]\b|\b(?:20GP|40GP|40HC)\b|\bB\d{3}\b)/g;
  const isTokenRegex = /^(?:PLN-\d{8}-\d+|S0[1-5]|20GP|40GP|40HC|B\d{3})$/;
  const parts = String(text || "").split(splitRegex);
  return parts.map((part, idx) =>
    isTokenRegex.test(part) ? (
      <span key={idx} className="mono chat-code">
        {part}
      </span>
    ) : (
      part
    )
  );
}

export default function AgentChatOverlay({
  mode, // "centered" | "drawer" | "embedded"
  isOpen,
  onClose,
  onSkipToCanvas,
  messages,
  quickReplies,
  isSending,
  onSendMessage,
  onFileUploaded,
}) {
  const [inputValue, setInputValue] = useState("");
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending, isOpen, mode]);

  if (mode === "drawer" && !isOpen) {
    return null;
  }

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isSending) return;
    setInputValue("");
    setUploadError("");
    onSendMessage(trimmed);
  }

  function handleQuickReply(label) {
    if (isSending) return;
    if (label.toLowerCase().includes("upload")) {
      fileInputRef.current?.click();
      return;
    }
    setUploadError("");
    onSendMessage(label);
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
      onFileUploaded(file.name, parsed);
    } catch (err) {
      setUploadError(err.message || "Gagal membaca file barang.");
    }
  }

  const isCentered = mode === "centered";
  const isEmbedded = mode === "embedded";

  const panelNode = (
    <div
      className={`chat-card ${
        isCentered
          ? "chat-card--centered"
          : isEmbedded
            ? "chat-card--embedded"
            : "chat-card--drawer"
      }`}
    >
      {/* Header */}
      {!isEmbedded && (
        <div className="chat-header">
          <div className="chat-header-left">
            <span className="brand-icon-box" aria-hidden="true">
              <Box size={15} strokeWidth={2} />
            </span>
            <div>
              <div className="chat-title">CargoLens Assistant</div>
              <div className="chat-subtitle">
                {isCentered
                  ? "Diskusikan kebutuhan muatan sebelum visualisasi 3D"
                  : "Minta revisi cepat atau konsultasi risiko"}
              </div>
            </div>
          </div>

          {isCentered ? (
            <button
              type="button"
              className="btn btn--pill btn--outline skip-btn"
              onClick={onSkipToCanvas}
              disabled={isSending}
            >
              <span>Lewati ke Kanvas 3D</span>
              <ArrowRight size={13} strokeWidth={1.9} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              onClick={onClose}
              aria-label="Tutup panel chat"
            >
              <X size={16} strokeWidth={1.9} />
            </button>
          )}
        </div>
      )}

      {/* Messages */}
      <div className="chat-messages">
        {messages.map((msg, idx) => (
          <div
            key={`${msg.role}-${idx}`}
            className={`chat-row chat-row--${msg.role}`}
          >
            <div className={`chat-bubble chat-bubble--${msg.role}`}>
              {formatMessageText(msg.content)}
            </div>
          </div>
        ))}

        {isSending && (
          <div className="chat-row chat-row--assistant">
            <div className="chat-bubble chat-bubble--assistant chat-thinking">
              <Loader2 size={13} strokeWidth={2} className="spin" />
              <span>Memproses permintaan dan tools...</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Replies */}
      {quickReplies.length > 0 && (
        <div className="chat-quick-replies">
          {quickReplies.map((label) => (
            <button
              key={label}
              type="button"
              className="chat-quick-pill"
              onClick={() => handleQuickReply(label)}
              disabled={isSending}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {uploadError && <div className="chat-upload-error">{uploadError}</div>}

      {/* Composer */}
      <form className="chat-composer" onSubmit={handleSubmit}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.csv"
          hidden
          onChange={handleFileChange}
        />
        <button
          type="button"
          className="composer-upload-btn"
          onClick={() => fileInputRef.current?.click()}
          disabled={isSending}
          title="Upload file JSON / CSV"
          aria-label="Upload file barang"
        >
          <Upload size={14} strokeWidth={1.8} />
        </button>

        <input
          type="text"
          className="chat-input"
          placeholder={
            isCentered
              ? "Tulis skenario, daftar barang, atau pilihan kontainer..."
              : "Minta revisi (mis. ganti ke 40HC)..."
          }
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          disabled={isSending}
        />

        <button
          type="submit"
          className="chat-send-btn"
          disabled={isSending || inputValue.trim() === ""}
          aria-label="Kirim pesan"
        >
          <Send size={14} strokeWidth={2} />
        </button>
      </form>
    </div>
  );

  if (isEmbedded) {
    return panelNode;
  }

  if (isCentered) {
    return (
      <div className="chat-scrim" role="dialog" aria-modal="true" aria-label="CargoLens Chat Intake">
        {panelNode}
      </div>
    );
  }

  return (
    <div className="chat-drawer-slot" role="complementary" aria-label="CargoLens Agent Chat">
      {panelNode}
    </div>
  );
}
