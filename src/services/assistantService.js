const API_BASE_URL =
  import.meta.env.VITE_AI_BACKEND_URL ||
  (import.meta.env.DEV ? "http://127.0.0.1:8000" : "");

const CLIENT_CACHE_TTL_MS = 20_000;
const clientResponseCache = new Map();

export function clearClientAssistantCache() {
  clientResponseCache.clear();
}

export async function sendRangerMessage({
  message,
  history = [],
  conversationId = null,
}) {
  const normalizedMsg = String(message || "").trim().toLowerCase();
  const cacheKey = `${normalizedMsg}::${history.length}`;
  const cached = clientResponseCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < CLIENT_CACHE_TTL_MS) {
    return cached.data;
  }

  const response = await fetch(`${API_BASE_URL}/api/assistant/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message,
      history,
      conversation_id: conversationId,
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.detail || "Failed to reach AI Ranger Assistant");
  }

  clientResponseCache.set(cacheKey, { data, savedAt: Date.now() });
  return data;
}
