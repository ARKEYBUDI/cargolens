import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Box,
  Loader2,
  MessageSquare,
  Minus,
  Send,
  Upload,
} from "lucide-react";
import { parseUploadedCargoFile } from "../utils/cargoParser";

function formatMessageText(text) {
  // Highlight ISO container codes, scenario IDs, item IDs, and plan IDs without stateful /g .test()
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
  mode, // "centered" | "floating"
  isOpen,
  onToggleOpen,
  onSkipToCanvas,
  messages,
  quickReplies,
  isSending,
  onSendMessage,
  onFileUploaded,
  leftDrawerOpen = false,
}) {
  const [inputValue, setInputValue] = useState("");
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef(null);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending, isOpen, mode]);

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

  // Minimized pill when in floating mode and collapsed (hidden if left drawer is open to prevent overlap)
  if (mode === "floating" && !isOpen) {
    if (leftDrawerOpen) {
      return null;
    }
    return (
      <button
        type="button"
        className="chat-fab glass-pill"
        onClick={onToggleOpen}
        aria-label="Buka Agent Chat"
      >
        <MessageSquare size={14} strokeWidth={1.6} />
        <span>Agent Chat</span>
      </button>
    );
  }

  const isCentered = mode === "centered";

  return (
    <div
      className={isCentered ? "chat-backdrop" : "chat-floating-anchor"}
      role={isCentered ? "dialog" : "complementary"}
      aria-label="CargoLens Agent Chat"
    >
      <div
        className={`chat-panel glass-drawer ${
          isCentered ? "chat-panel--centered" : "chat-panel--floating"
        }`}
      >
        {/* Header */}
        <div className="chat-header">
          <div className="chat-header-title">
            <span className="brand-icon" aria-hidden="true">
              <Box size={15} strokeWidth={1.6} />
            </span>
            <div>
              <div className="chat-title">CargoLens Assistant</div>
              {isCentered && (
                <div className="chat-subtitle">
                  Diskusikan kebutuhan muatan sebelum visualisasi 3D
                </div>
              )}
            </div>
          </div>

          {isCentered ? (
            <button
              type="button"
              className="text-btn"
              onClick={onSkipToCanvas}
              disabled={isSending}
            >
              <span>Lewati ke Kanvas 3D</span>
              <ArrowRight size={13} strokeWidth={1.6} />
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn icon-btn--round"
              onClick={onToggleOpen}
              title="Minimize chat"
              aria-label="Minimize chat"
            >
              <Minus size={14} strokeWidth={1.6} />
            </button>
          )}
        </div>

        {/* Message List */}
        <div className="chat-messages">
          {messages.map((msg, idx) => (
            <div
              key={`${msg.role}-${idx}`}
              className={`chat-bubble-row ${
                msg.role === "user"
                  ? "chat-bubble-row--user"
                  : "chat-bubble-row--assistant"
              }`}
            >
              <div
                className={`chat-bubble ${
                  msg.role === "user"
                    ? "chat-bubble--user"
                    : "chat-bubble--assistant"
                }`}
              >
                {formatMessageText(msg.content)}
              </div>
            </div>
          ))}

          {isSending && (
            <div className="chat-bubble-row chat-bubble-row--assistant">
              <div className="chat-bubble chat-bubble--assistant chat-thinking">
                <Loader2 size={13} strokeWidth={1.7} className="spin" />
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
                className="chat-quick-btn"
                onClick={() => handleQuickReply(label)}
                disabled={isSending}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {uploadError && (
          <div className="chat-upload-error">{uploadError}</div>
        )}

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
            className="icon-btn icon-btn--round"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            title="Upload file JSON / CSV"
            aria-label="Upload file barang"
          >
            <Upload size={14} strokeWidth={1.6} />
          </button>

          <input
            type="text"
            className="chat-input"
            placeholder={
              isCentered
                ? "Tulis kebutuhan muatan, skenario, atau tipe kontainer..."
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
            <Send size={13} strokeWidth={1.7} />
          </button>
        </form>
      </div>
    </div>
  );
}
