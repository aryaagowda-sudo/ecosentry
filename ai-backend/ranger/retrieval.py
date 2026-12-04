from collections import Counter
from datetime import datetime
import threading
import time
from typing import Any
from database.supabase_client import get_supabase_client

CACHE_TTL_SECONDS = 15.0
_cache_lock = threading.Lock()
_retrieval_cache: dict[tuple[Any, ...], tuple[float, Any]] = {}


def clear_retrieval_cache() -> None:
    """Invalidate all cached Supabase retrieval entries."""
    with _cache_lock:
        _retrieval_cache.clear()


def _get_cached(key: tuple[Any, ...]) -> tuple[bool, Any]:
    now = time.monotonic()
    with _cache_lock:
        entry = _retrieval_cache.get(key)
        if entry and now - entry[0] < CACHE_TTL_SECONDS:
            return True, entry[1]
        if entry:
            _retrieval_cache.pop(key, None)
    return False, None


def _set_cached(key: tuple[Any, ...], value: Any) -> Any:
    with _cache_lock:
        _retrieval_cache[key] = (time.monotonic(), value)
    return value


def _to_local_time_str(iso_value: str | None) -> str | None:
    if not iso_value:
        return iso_value
    try:
        dt = datetime.fromisoformat(iso_value.replace("Z", "+00:00"))
        local_dt = dt.astimezone()
        return local_dt.strftime("%Y-%m-%d %H:%M:%S %Z").strip()
    except ValueError:
        return iso_value


def _normalize_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    normalized = []
    for row in rows:
        item = dict(row)
        if "detected_at" in item and item["detected_at"]:
            item["detected_at_local"] = _to_local_time_str(item["detected_at"])
        if "last_updated" in item and item["last_updated"]:
            item["last_updated_local"] = _to_local_time_str(item["last_updated"])
        normalized.append(item)
    return normalized


def get_active_incidents(limit: int = 100) -> list[dict[str, Any]]:
    """Fetch unresolved threat alerts ordered by most recently detected."""
    cache_key = ("active_incidents", limit)
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    supabase = get_supabase_client()
    response = (
        supabase.table("threat_alerts")
        .select(
            "id, node_id, sensor_id, threat_type, confidence_score, "
            "audio_clip_url, detected_at, resolved, location, status"
        )
        .eq("status", "UNRESOLVED")
        .order("detected_at", desc=True)
        .limit(limit)
        .execute()
    )
    return _set_cached(cache_key, _normalize_rows(response.data or []))


def get_incident_summary() -> dict[str, Any]:
    """Compute exact aggregate counts and breakdowns across all threat_alerts rows."""
    cache_key = ("incident_summary",)
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    supabase = get_supabase_client()
    response = (
        supabase.table("threat_alerts")
        .select("id, node_id, sensor_id, threat_type, confidence_score, resolved, location, status")
        .execute()
    )
    rows = response.data or []

    status_counts: Counter[str] = Counter()
    type_counts: Counter[str] = Counter()
    location_counts: Counter[str] = Counter()
    sensor_counts: Counter[str] = Counter()
    confidences: list[float] = []

    for row in rows:
        status_val = str(row.get("status") or ("RESOLVED" if row.get("resolved") else "UNRESOLVED")).upper()
        status_counts[status_val] += 1
        type_counts[str(row.get("threat_type") or "unknown")] += 1
        location_counts[str(row.get("location") or "Unknown")] += 1
        sensor_counts[str(row.get("sensor_id") or row.get("node_id") or "UNKNOWN")] += 1
        if row.get("confidence_score") is not None:
            confidences.append(float(row["confidence_score"]))

    summary = {
        "total_alerts": len(rows),
        "by_status": dict(status_counts.most_common()),
        "by_threat_type": dict(type_counts.most_common()),
        "by_location": dict(location_counts.most_common()),
        "by_sensor_id": dict(sensor_counts.most_common()),
        "average_confidence": round(sum(confidences) / len(confidences), 4) if confidences else None,
    }
    return _set_cached(cache_key, summary)


def get_incidents_by_location_or_node(
    location: str | None = None,
    node_id: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Fetch threat alerts filtered by location text and/or node_id."""
    cache_key = ("incidents_by_filter", (location or "").lower(), node_id or "", limit)
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    supabase = get_supabase_client()
    query = supabase.table("threat_alerts").select(
        "id, node_id, sensor_id, threat_type, confidence_score, "
        "audio_clip_url, detected_at, resolved, location, status"
    )

    if node_id:
        query = query.or_(f"node_id.eq.{node_id},sensor_id.eq.{node_id}")
    if location:
        query = query.ilike("location", f"%{location}%")

    response = query.order("detected_at", desc=True).limit(limit).execute()
    return _set_cached(cache_key, _normalize_rows(response.data or []))


def get_node_status(node_id: str | None = None) -> list[dict[str, Any]]:
    """Fetch forest node health, battery level, coordinates, and last update time."""
    cache_key = ("node_status", node_id or "")
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    supabase = get_supabase_client()
    query = supabase.table("nodes").select(
        "node_id, location_name, latitude, longitude, status, battery_level, last_updated"
    )

    if node_id:
        query = query.eq("node_id", node_id)

    response = query.order("node_id").execute()
    return _set_cached(cache_key, _normalize_rows(response.data or []))


def get_audio_analysis(alert_id: str) -> dict[str, Any] | None:
    """Fetch acoustic detection details and confidence score for a specific threat alert."""
    cache_key = ("audio_analysis", alert_id)
    hit, cached = _get_cached(cache_key)
    if hit:
        return cached

    supabase = get_supabase_client()
    response = (
        supabase.table("threat_alerts")
        .select(
            "id, node_id, sensor_id, threat_type, confidence_score, "
            "audio_clip_url, detected_at, resolved, location, status"
        )
        .eq("id", alert_id)
        .limit(1)
        .execute()
    )
    rows = _normalize_rows(response.data or [])
    result = rows[0] if rows else None
    return _set_cached(cache_key, result)
