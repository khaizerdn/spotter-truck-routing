"""OpenRouteService (HeiGIT) client: truck routing and place search.

ORS moved from api.openrouteservice.org to api.heigit.org in 2026; the old
host now answers 410 Gone.
"""

from __future__ import annotations

from dataclasses import dataclass

import requests
from django.conf import settings

from ..checkpoints import Step
from ..geometry import METERS_PER_MILE, LatLon
from .errors import ProviderError

BASE_URL = "https://api.heigit.org"
DIRECTIONS_PATH = "/openrouteservice/v2/directions/driving-hgv/geojson"
AUTOCOMPLETE_PATH = "/pelias/v1/autocomplete"
TIMEOUT_S = 25

# ORS only computes alternative routes for trips up to 100 km.
ALTERNATIVES_LIMIT_KM = 100
ERROR_LIMITS = 2004  # "request exceeds server configuration limits"
ERROR_NO_ROUTE = 2010  # "could not find routable point" / no route

# A loaded tractor-trailer weighs the load plus roughly this much (tractor,
# trailer, fuel). Used only for the routing weight restriction.
TARE_WEIGHT_LB = 35_000
LB_PER_TONNE = 2204.62


@dataclass(frozen=True)
class OrsRoute:
    points: list[LatLon]
    steps: list[Step]
    distance_mi: float
    duration_h: float


@dataclass(frozen=True)
class Place:
    label: str
    lat: float
    lon: float


def _headers() -> dict:
    if not settings.ORS_API_KEY:
        raise ProviderError("The server has no OpenRouteService API key configured.", 500)
    return {"Authorization": settings.ORS_API_KEY, "Content-Type": "application/json"}


def directions(
    waypoints: list[LatLon],
    load_lb: float,
    alternatives: int = 0,
    session: requests.Session | None = None,
) -> list[OrsRoute]:
    """Truck routes through `waypoints` (lat, lon). Returns 1 route, or up to
    `alternatives` when asked (short trips only)."""
    gross_tonnes = round((load_lb + TARE_WEIGHT_LB) / LB_PER_TONNE, 1)
    body: dict = {
        "coordinates": [[lon, lat] for lat, lon in waypoints],
        "radiuses": [-1] * len(waypoints),  # snap to the nearest road, however far
        "options": {"vehicle_type": "hgv", "profile_params": {"restrictions": {"weight": gross_tonnes}}},
        "units": "m",
    }
    if alternatives:
        body["alternative_routes"] = {"target_count": alternatives, "share_factor": 0.6, "weight_factor": 1.6}

    http = session or requests
    try:
        resp = http.post(BASE_URL + DIRECTIONS_PATH, json=body, headers=_headers(), timeout=TIMEOUT_S)
    except requests.RequestException as exc:
        raise ProviderError("Could not reach the routing service. Try again.") from exc

    data = _json(resp)
    if resp.status_code != 200:
        code = (data.get("error") or {}).get("code") if isinstance(data.get("error"), dict) else None
        if code == ERROR_LIMITS and alternatives:
            raise AlternativesUnavailable()
        if code == ERROR_NO_ROUTE or resp.status_code == 404:
            raise ProviderError("No truck route was found between these places.", 422)
        if resp.status_code == 429:
            raise ProviderError("The routing service rate limit was reached. Wait a minute and try again.", 503)
        raise ProviderError("The routing service returned an error.")

    return [_parse_feature(f) for f in data.get("features", [])]


class AlternativesUnavailable(Exception):
    """ORS refused `alternative_routes` for this trip (too long)."""


def _parse_feature(feature: dict) -> OrsRoute:
    coords = feature["geometry"]["coordinates"]
    props = feature["properties"]
    steps = [
        Step(start=s["way_points"][0], end=s["way_points"][1], seconds=s["duration"])
        for seg in props.get("segments", [])
        for s in seg.get("steps", [])
    ]
    summary = props.get("summary", {})
    return OrsRoute(
        points=[(lat, lon) for lon, lat, *_ in coords],
        steps=steps,
        distance_mi=summary.get("distance", 0.0) / METERS_PER_MILE,
        duration_h=summary.get("duration", 0.0) / 3600,
    )


def autocomplete(text: str, size: int = 6) -> list[Place]:
    params = {"text": text, "size": size, "layers": "locality,localadmin,address,venue,street,county,region"}
    try:
        resp = requests.get(BASE_URL + AUTOCOMPLETE_PATH, params=params, headers=_headers(), timeout=10)
    except requests.RequestException as exc:
        raise ProviderError("Could not reach the place search service.") from exc
    if resp.status_code == 429:
        raise ProviderError("Place search rate limit reached. Wait a moment and try again.", 503)
    if resp.status_code != 200:
        raise ProviderError("Place search failed.")
    out = []
    for f in _json(resp).get("features", []):
        lon, lat = f["geometry"]["coordinates"][:2]
        out.append(Place(label=f["properties"].get("label", ""), lat=lat, lon=lon))
    return out


def _json(resp: requests.Response) -> dict:
    try:
        data = resp.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}
