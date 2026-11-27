from collections.abc import Sequence
from datetime import datetime, timedelta, timezone
from math import asin, cos, radians, sin, sqrt
from statistics import fmean
from typing import Any


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in kilometers."""
    lat1_rad, lat2_rad = radians(lat1), radians(lat2)
    delta_lat = radians(lat2 - lat1)
    delta_lon = radians(lon2 - lon1)
    hav = sin(delta_lat / 2) ** 2 + cos(lat1_rad) * cos(lat2_rad) * sin(delta_lon / 2) ** 2
    return 6371.0088 * 2 * asin(sqrt(hav))


def analyze_vessel(
    vessel: dict[str, Any],
    speed_samples: Sequence[float],
    port_lat: float,
    port_lon: float,
    anchorage_radius_km: float,
) -> dict[str, Any]:
    samples = [max(0.0, float(speed)) for speed in speed_samples[-5:]]
    smoothed_sog = fmean(samples) if samples else max(0.0, float(vessel.get("sog") or 0))
    distance_km = haversine_km(vessel["latitude"], vessel["longitude"], port_lat, port_lon)
    distance_nm = distance_km / 1.852
    at_anchorage = distance_km <= anchorage_radius_km and smoothed_sog < 2.5
    eta = None
    if smoothed_sog > 0.3 and not at_anchorage:
        eta = (datetime.now(timezone.utc) + timedelta(hours=distance_nm / smoothed_sog)).isoformat()

    previous_samples = speed_samples[-50:-5]
    cruising_samples = [float(speed) for speed in previous_samples if float(speed) >= 5]
    cruise_sog = fmean(cruising_samples) if cruising_samples else None
    alerts: list[dict[str, str]] = []
    if at_anchorage:
        alerts.append({
            "type": "anchorage",
            "label": "Attente au mouillage",
            "severity": "warning",
        })
    if (
        cruise_sog is not None
        and cruise_sog >= 8
        and smoothed_sog < cruise_sog * 0.55
        and distance_km > anchorage_radius_km
    ):
        alerts.append({
            "type": "slowdown",
            "label": "Ralentissement anormal",
            "severity": "critical",
        })

    result = dict(vessel)
    result.update({
        "smoothed_sog": round(smoothed_sog, 1),
        "distance_to_port_km": round(distance_km, 1),
        "distance_to_port_nm": round(distance_nm, 1),
        "eta": eta,
        "cruise_sog": round(cruise_sog, 1) if cruise_sog is not None else None,
        "alerts": alerts,
    })
    return result
