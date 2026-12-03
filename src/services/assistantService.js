const API_BASE_URL =
  import.meta.env.VITE_AI_BACKEND_URL || "http://127.0.0.1:8000";

export async function sendRangerMessage({
  message,
  history = [],
  conversationId = null,
}) {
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

  return data;
}