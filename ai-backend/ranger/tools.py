from typing import Any
from ranger import retrieval


def fetch_active_incidents(limit: int = 20) -> list[dict[str, Any]]:
    """Retrieve currently UNRESOLVED threat alerts from EcoSentry."""
    return retrieval.get_active_incidents(limit=limit)


def fetch_incidents_by_location_or_node(
    location: str | None = None,
    node_id: str | None = None,
    limit: int = 20,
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


RANGER_TOOLS = [
    fetch_active_incidents,
    fetch_incidents_by_location_or_node,
    fetch_node_status,
    fetch_audio_analysis,
]