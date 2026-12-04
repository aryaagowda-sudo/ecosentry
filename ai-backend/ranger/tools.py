from typing import Any
from ranger import retrieval


def fetch_active_incidents(limit: int = 100) -> list[dict[str, Any]]:
    """Retrieve currently UNRESOLVED threat alerts from EcoSentry."""
    return retrieval.get_active_incidents(limit=limit)


def fetch_incidents_by_location_or_node(
    location: str | None = None,
    node_id: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Retrieve threat alerts filtered by location name and/or node_id."""
    return retrieval.get_incidents_by_location_or_node(
        location=location,
        node_id=node_id,
        limit=limit,
    )


def fetch_node_status(node_id: str | None = None) -> list[dict[str, Any]]:
    """Retrieve node status, coordinates, battery level, and last update timestamp."""
    return retrieval.get_node_status(node_id=node_id)


def fetch_audio_analysis(alert_id: str) -> dict[str, Any] | None:
    """Retrieve acoustic detection details and confidence score for a specific threat alert ID."""
    return retrieval.get_audio_analysis(alert_id=alert_id)


def fetch_incident_summary() -> dict[str, Any]:
    """Retrieve exact database-wide threat alert counts and breakdowns (total_alerts, by_status, by_threat_type, by_location, by_sensor_id, average_confidence). Always use this for counts, distributions, or most-common questions."""
    return retrieval.get_incident_summary()


RANGER_TOOLS = [
    fetch_incident_summary,
    fetch_active_incidents,
    fetch_incidents_by_location_or_node,
    fetch_node_status,
    fetch_audio_analysis,
]