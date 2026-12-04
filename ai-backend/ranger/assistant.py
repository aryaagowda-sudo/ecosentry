from functools import lru_cache
import os
from pathlib import Path
import re
import threading
import time
from typing import Any
from dotenv import load_dotenv
from google import genai
from google.genai import types
from google.genai.errors import APIError
from ranger.prompts import RANGER_SYSTEM_PROMPT
from ranger.tools import RANGER_TOOLS

env_path = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(env_path)

DEFAULT_MODEL = "gemini-2.5-flash"
FALLBACK_MODELS = [
    DEFAULT_MODEL,
    "gemini-3.5-flash-lite",
]
RESPONSE_CACHE_TTL_SECONDS = 30.0
_response_cache_lock = threading.Lock()
_response_cache: dict[tuple[str, tuple[tuple[str, str], ...]], tuple[float, dict[str, Any]]] = {}

UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)


def clear_assistant_cache() -> None:
    """Invalidate cached LLM responses."""
    with _response_cache_lock:
        _response_cache.clear()


@lru_cache(maxsize=1)
def get_gemini_client() -> genai.Client:
    api_key = os.getenv("LLM_API_KEY") or os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("Missing LLM_API_KEY (or GEMINI_API_KEY) in ai-backend/.env")
    return genai.Client(api_key=api_key)


def _collect_ids_from_obj(obj: Any, seen: set[str], ordered: list[str]) -> None:
    if isinstance(obj, dict):
        for key in ("id", "alert_id", "incident_id"):
            val = obj.get(key)
            if isinstance(val, str):
                cleaned = val.strip()
                if cleaned and UUID_RE.fullmatch(cleaned) and cleaned not in seen:
                    seen.add(cleaned)
                    ordered.append(cleaned)

        for value in obj.values():
            _collect_ids_from_obj(value, seen, ordered)

    elif isinstance(obj, list):
        for item in obj:
            _collect_ids_from_obj(item, seen, ordered)


def _extract_incident_ids(response: Any, reply_text: str) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []

    # 1. Pull IDs from automatic tool/function responses if available
    afc_history = getattr(response, "automatic_function_calling_history", None) or []
    for content in afc_history:
        parts = getattr(content, "parts", None) or []
        for part in parts:
            fn_response = getattr(part, "function_response", None)
            if fn_response is not None:
                _collect_ids_from_obj(getattr(fn_response, "response", None), seen, ordered)

    # 2. Fallback: extract any UUIDs present in the assistant's reply text
    for match in UUID_RE.findall(reply_text or ""):
        if match not in seen:
            seen.add(match)
            ordered.append(match)

    return ordered


def _build_cache_key(
    message: str, history: list[dict[str, str]] | None
) -> tuple[str, tuple[tuple[str, str], ...]]:
    normalized_msg = " ".join((message or "").strip().lower().split())
    normalized_hist = tuple(
        (
            "user" if t.get("role") == "user" else "model",
            " ".join((t.get("content") or "").strip().split()),
        )
        for t in (history or [])[-4:]
        if (t.get("content") or "").strip()
    )
    return (normalized_msg, normalized_hist)


def _is_invalid_reply(reply_text: str, incident_ids: list[str]) -> bool:
    """Reject empty, truncated, or malformed JSON-fragment replies."""
    stripped = (reply_text or "").strip()
    if not stripped:
        return True
    if stripped.startswith((",", "}", "]")):
        return True
    if stripped.endswith("}") and "{" not in stripped:
        return True
    if incident_ids and len(stripped) < 10:
        return True
    return False


def ask_ranger_assistant(
    message: str,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """Send a ranger prompt to Gemini with backend tools and return reply + referenced alert IDs."""
    cache_key = _build_cache_key(message, history)
    now = time.monotonic()
    with _response_cache_lock:
        cached = _response_cache.get(cache_key)
        if cached and now - cached[0] < RESPONSE_CACHE_TTL_SECONDS:
            return cached[1]
        if cached:
            _response_cache.pop(cache_key, None)

    client = get_gemini_client()

    contents: list[types.Content] = []
    if history:
        for turn in history:
            role = "user" if turn.get("role") == "user" else "model"
            text = turn.get("content", "").strip()
            if text:
                contents.append(
                    types.Content(role=role, parts=[types.Part.from_text(text=text)])
                )

    contents.append(
        types.Content(role="user", parts=[types.Part.from_text(text=message)])
    )

    response = None
    reply_text = ""
    incident_ids: list[str] = []
    last_exc: Exception | None = None

    for model_name in FALLBACK_MODELS:
        for attempt in range(3):
            try:
                candidate_response = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        system_instruction=RANGER_SYSTEM_PROMPT,
                        tools=RANGER_TOOLS,
                        temperature=0.2,
                    ),
                )
            except APIError as exc:
                last_exc = exc
                status_code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
                msg = str(exc)
                is_transient = (
                    status_code in (429, 500, 503)
                    or "503" in msg
                    or "UNAVAILABLE" in msg
                )
                if not is_transient or attempt == 2:
                    break
                time.sleep(0.8 * (2**attempt))
                continue

            candidate_reply = (candidate_response.text or "").strip()
            candidate_ids = _extract_incident_ids(candidate_response, candidate_reply)
            if _is_invalid_reply(candidate_reply, candidate_ids):
                last_exc = RuntimeError(
                    f"Malformed assistant reply from {model_name}: {candidate_reply!r}"
                )
                if attempt < 2:
                    time.sleep(0.5 * (2**attempt))
                    continue
                break

            response = candidate_response
            reply_text = candidate_reply
            incident_ids = candidate_ids
            break

        if response is not None:
            break

    if response is None:
        raise last_exc or RuntimeError("Failed to generate assistant response.")

    result = {
        "reply": reply_text,
        "incident_ids": incident_ids,
    }
    with _response_cache_lock:
        _response_cache[cache_key] = (time.monotonic(), result)

    return result
