import React, { useEffect, useRef, useState } from "react";
import { sendRangerMessage } from "../services/assistantService";
import "./RangerAssistant.css";

const QUICK_PROMPTS = [
  "Show all unresolved threat alerts",
  "Check node statuses and battery levels",
  "Summarize high-confidence acoustic detections",
];

function renderInlineMarkdown(text, keyPrefix = "md", onSelectIncident) {
  const tokenRegex =
    /(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;
  const parts = text.split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-${idx}`} className="ranger-md-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const inner = part.slice(1, -1);
      if (
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          inner
        ) &&
        onSelectIncident
      ) {
        return (
          <button
            key={`${keyPrefix}-${idx}`}
            type="button"
            className="ranger-alert-link"
            onClick={() => onSelectIncident(inner)}
            title={`Inspect alert ${inner}`}
          >
            {inner.slice(0, 8)}…
          </button>
        );
      }

      return (
        <code key={`${keyPrefix}-${idx}`} className="ranger-md-code">
          {inner}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={`${keyPrefix}-${idx}`} className="ranger-md-italic">
          {part.slice(1, -1)}
        </em>
      );
    }

    if (
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        part
      ) &&
      onSelectIncident
    ) {
      return (
        <button
          key={`${keyPrefix}-${idx}`}
          type="button"
          className="ranger-alert-link"
          onClick={() => onSelectIncident(part)}
          title={`Inspect alert ${part}`}
        >
          {part.slice(0, 8)}…
        </button>
      );
    }

    return <React.Fragment key={`${keyPrefix}-${idx}`}>{part}</React.Fragment>;
  });
}

function renderFormattedMessage(content, onSelectIncident) {
  if (!content) return null;

  const lines = content.split("\n");

  return lines.map((line, idx) => {
    const trimmed = line.trim();

    if (!trimmed) {
      return <div key={idx} className="ranger-md-spacer" />;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      return (
        <div
          key={idx}
          className={`ranger-md-heading ranger-md-heading--h${level}`}
        >
          {renderInlineMarkdown(headingText, `h-${idx}`, onSelectIncident)}
        </div>
      );
    }

    return (
      <div key={idx} className="ranger-md-line">
        {renderInlineMarkdown(line, `l-${idx}`, onSelectIncident)}
      </div>
    );
  });
}

  const renderMessageContent = (content) => {
    if (!content) return null;
    const parts = content.split(ALERT_ID_PATTERN);

    return parts.map((part, index) => {
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(part)) {
        return (
          <button
            key={index}
            type="button"
            onClick={() => onSelectIncident?.(part)}
            className="inline-alert-link"
            title="View Alert Details"
          >
            {part.slice(0, 8)}...
          </button>
        );
      }
      return part;
    });
  };

function CuteAnimeBot({ size = 44 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="ranger-bot-svg"
      aria-hidden="true"
    >
      {/* Antenna */}
      <line
        x1="32"
        y1="6"
        x2="32"
        y2="15"
        stroke="#6ee7b7"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="32" cy="6" r="4" fill="#34d399" className="ranger-bot-beacon" />

      {/* Ears / Side Pods */}
      <rect x="6" y="24" width="6" height="14" rx="3" fill="#059669" />
      <rect x="52" y="24" width="6" height="14" rx="3" fill="#059669" />

      {/* Head Shell */}
      <rect
        x="12"
        y="15"
        width="40"
        height="34"
        rx="14"
        fill="#0f172a"
        stroke="#34d399"
        strokeWidth="2.5"
      />

      {/* Inner Visor Screen */}
      <rect x="17" y="21" width="30" height="20" rx="9" fill="#020617" />

      {/* Anime Sparkle Eyes */}
      <g className="ranger-bot-eyes">
        <ellipse cx="25.5" cy="30.5" rx="3.4" ry="4.4" fill="#67e8f9" />
        <circle cx="24.3" cy="28.8" r="1.3" fill="#ffffff" />

        <ellipse cx="38.5" cy="30.5" rx="3.4" ry="4.4" fill="#67e8f9" />
        <circle cx="37.3" cy="28.8" r="1.3" fill="#ffffff" />
      </g>

      {/* Rosy Cheeks */}
      <ellipse cx="20.5" cy="35.5" rx="2.6" ry="1.4" fill="#fb7185" opacity="0.75" />
      <ellipse cx="43.5" cy="35.5" rx="2.6" ry="1.4" fill="#fb7185" opacity="0.75" />

      {/* Cute Smile */}
      <path
        d="M29 35.5C30.2 37.3 33.8 37.3 35 35.5"
        stroke="#a7f3d0"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Mini Collar */}
      <path
        d="M22 50H42L45 56H19L22 50Z"
        fill="#065f46"
        stroke="#34d399"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const ALERT_ID_PATTERN =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

export default function RangerAssistant({ onSelectIncident }) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content:
        "Konnichiwa, Ranger! EcoSentry AI Bot online. Ask about unresolved alerts, threat classifications, confidence scores, or node health.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [conversationId] = useState(() => `ranger_${Date.now()}`);

  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, loading, isOpen]);

  async function handleSend(textToSend) {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || loading) return;

    setError("");
    const nextHistory = [...messages, { role: "user", content: trimmed }];
    setMessages(nextHistory);
    if (!textToSend) setInput("");
    setLoading(true);

    try {
      const apiHistory = messages
        .slice(1)
        .slice(-10)
        .map((m) => ({ role: m.role, content: m.content }));

      const data = await sendRangerMessage({
        message: trimmed,
        history: apiHistory,
        conversationId,
      });

      setMessages([
        ...nextHistory,
        {
          role: "assistant",
          content: data.reply,
          incidentIds: data.incident_ids || [],
        },
      ]);
    } catch (err) {
      setError(err.message || "Could not connect to AI backend.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    handleSend();
  }

  if (!isOpen) {
    return (
      <div className="ranger-launcher-wrap">
        <span className="ranger-launcher-bubble">Need intel, Ranger?</span>
        <button
          type="button"
          className="ranger-robot-fab"
          onClick={() => setIsOpen(true)}
          aria-label="Open AI Ranger Assistant"
          title="Open AI Ranger Assistant"
        >
          <CuteAnimeBot size={48} />
        </button>
      </div>
    );
  }

  return (
    <div className="ranger-assistant-panel ranger-assistant-panel--pop">
      <div className="ranger-assistant-header">
        <div className="ranger-header-title">
          <CuteAnimeBot size={34} />
          <div>
            <h3>AI Ranger Bot</h3>
            <span>Grounded in EcoSentry DB</span>
          </div>
        </div>

        <button
          type="button"
          className="ranger-toggle-btn"
          onClick={() => setIsOpen(false)}
          aria-label="Minimize assistant"
          title="Minimize"
        >
          ✕
        </button>
      </div>

      <div className="ranger-quick-prompts">
        {QUICK_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={loading}
            onClick={() => handleSend(prompt)}
          >
            {prompt}
          </button>
        ))}
      </div>

      <div className="ranger-messages">
        {messages.map((msg, idx) => (
          <div key={idx} className={`ranger-msg ranger-msg--${msg.role}`}>
            <div className="ranger-msg-role">
              {msg.role === "user" ? "Ranger" : "Ranger Bot"}
            </div>
            <div className="ranger-msg-body">{renderFormattedMessage( msg.content, onSelectIncident)}</div>

            {/* Add this chip bar right below the message content: */}
            {msg.incidentIds && msg.incidentIds.length > 0 && (
              <div className="referenced-alerts-bar">
                <span className="referenced-label">Referenced Alerts:</span>
                {msg.incidentIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectIncident?.(id)}
                    className="alert-chip"
                  >
                    #{id.slice(0, 8)}
                  </button>
                ))}
              </div>
            )}

          </div>
        ))}

        {loading && (
          <div className="ranger-msg ranger-msg--assistant ranger-msg--loading">
            Scanning EcoSentry telemetry...
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {error && <div className="ranger-error">{error}</div>}

      <form onSubmit={handleSubmit} className="ranger-input-form">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about alerts, sensors, or nodes..."
          disabled={loading}
        />
        <button type="submit" disabled={loading || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}