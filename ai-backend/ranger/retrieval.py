from typing import Any
from database.supabase_client import get_supabase_client


def get_active_incidents(limit: int = 20) -> list[dict[str, Any]]:
    """Fetch unresolved threat alerts ordered by most recently detected."""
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
    return response.data or []


def get_incidents_by_location_or_node(
    location: str | None = None,
    node_id: str | None = None,
    limit: int = 20,
) -> list[dict[str, Any]]:
    """Fetch threat alerts filtered by location text and/or node_id."""
    supabase = get_supabase_client()
    query = supabase.table("threat_alerts").select(
        "id, node_id, sensor_id, threat_type, confidence_score, "
        "audio_clip_url, detected_at, resolved, location, status"
    )

    if node_id:
        query = query.eq("node_id", node_id)
    if location:
        query = query.ilike("location", f"%{location}%")

    response = query.order("detected_at", desc=True).limit(limit).execute()
    return response.data or []


def get_node_status(node_id: str | None = None) -> list[dict[str, Any]]:
    """Fetch forest node health, battery level, coordinates, and last update time."""
    supabase = get_supabase_client()
    query = supabase.table("nodes").select(
        "node_id, location_name, latitude, longitude, status, battery_level, last_updated"
    )

    if node_id:
        query = query.eq("node_id", node_id)

    response = query.order("node_id").execute()
    return response.data or []


def get_audio_analysis(alert_id: str) -> dict[str, Any] | None:
    """Fetch acoustic detection details and confidence score for a specific threat alert."""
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
    rows = response.data or []
    return rows[0] if rows else None