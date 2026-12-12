"""Open-Meteo hourly forecast client (no API key).

One request can carry many locations, so points are sent in chunks and the
chunks run in parallel. Each point's series is cached for 30 minutes, keyed by
its rounded position and the hour window, so moving the spacing toggle or
re-running a search does not call the API again.

Open-Meteo's free tier limits requests per IP address. Hosting platforms share
outgoing addresses between many apps, so the server can be refused even when
this app has made few calls. Then `fetch` raises `RateLimited` listing the
points it still needs, and the browser fetches them from its own address and
sends them back (`browser_query`, `parse_hourly`). Forecasts sent by a browser
are used for that request only and never written to the shared cache.
"""

from __future__ import annotations

import logging
import math
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import requests
from django.core.cache import cache

from ..geometry import LatLon
from ..risk import Weather
from .errors import ProviderError

URL = "https://api.open-meteo.com/v1/forecast"
HOURLY_VARS = "wind_speed_10m,wind_gusts_10m,rain,showers,snowfall"
CHUNK = 100
WORKERS = 4
CACHE_S = 30 * 60
GRID_DEG = 0.1  # positions are rounded to this before fetching (≈ 7–11 km,
# about the forecast models' own resolution); nearby points share one fetch
TIMEOUT_S = 25

log = logging.getLogger(__name__)


class RateLimited(ProviderError):
    """Open-Meteo refused the server's request. `missing` lists the snapped
    points that still have no forecast, for the browser to fetch instead."""

    def __init__(self, missing: list[LatLon] | None = None):
        super().__init__("The weather service is busy right now. Try again in a few minutes.", 503)
        self.missing = missing or []


@dataclass(frozen=True)
class Series:
    """Hourly weather at one place. hours[i] is `start + i` hours."""

    start: datetime
    hours: list[Weather]

    def at(self, when: datetime) -> Weather:
        """Weather for the hour nearest `when` (clamped to the window)."""
        # floor(x + 0.5): half past the hour rounds up (Python's round() would
        # round 0.5 to even), matching the forecast hour shown in the UI.
        i = math.floor((when - self.start).total_seconds() / 3600 + 0.5)
        return self.hours[min(max(i, 0), len(self.hours) - 1)]


def snap(point: LatLon) -> LatLon:
    lat, lon = point
    return (round(round(lat / GRID_DEG) * GRID_DEG, 4), round(round(lon / GRID_DEG) * GRID_DEG, 4))


def fetch(
    points: list[LatLon],
    start: datetime,
    end: datetime,
    provided: dict[LatLon, Series] | None = None,
    server_fetch: bool = True,
) -> dict[LatLon, Series]:
    """Hourly series for each point between two whole UTC hours (inclusive).

    Keys of the result are the *snapped* points; look up with `snap(p)`.
    Series in `provided` (from the browser) are used first and not cached.
    With `server_fetch=False`, or if Open-Meteo refuses the server, raises
    `RateLimited` with the points still missing.
    """
    start, end = _utc_hour(start), _utc_hour(end)
    wanted = sorted({snap(p) for p in points})
    key = lambda p: f"om:{p[0]}:{p[1]}:{start:%Y%m%d%H}:{end:%Y%m%d%H}"  # noqa: E731

    result: dict[LatLon, Series] = {p: provided[p] for p in wanted if provided and p in provided}
    rest = [p for p in wanted if p not in result]
    cached = cache.get_many([key(p) for p in rest])
    missing = []
    for p in rest:
        hit = cached.get(key(p))
        if hit is not None:
            result[p] = hit
        else:
            missing.append(p)

    if not missing:
        return result
    if not server_fetch:
        raise RateLimited(missing)

    chunks = [missing[i : i + CHUNK] for i in range(0, len(missing), CHUNK)]
    try:
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            for chunk_result in pool.map(lambda c: _fetch_chunk(c, start, end), chunks):
                result.update(chunk_result)
    except RateLimited as exc:
        raise RateLimited(missing) from exc
    cache.set_many({key(p): result[p] for p in missing}, CACHE_S)
    return result


def browser_query(start: datetime, end: datetime) -> dict[str, str]:
    """The Open-Meteo query (without latitude/longitude) the browser should send,
    so both sides ask for exactly the same variables, units and hours."""
    start, end = _utc_hour(start), _utc_hour(end)
    return {
        "hourly": HOURLY_VARS,
        "wind_speed_unit": "mph",
        "precipitation_unit": "inch",
        "timezone": "UTC",
        "start_hour": f"{start:%Y-%m-%dT%H:00}",
        "end_hour": f"{end:%Y-%m-%dT%H:00}",
    }


VARIABLES = tuple(HOURLY_VARS.split(","))


def parse_hourly(hourly: dict, start: datetime, hours: int) -> Series:
    """A Series from an Open-Meteo `hourly` object sent back by the browser
    (already validated: each variable is a list of `hours` numbers or nulls)."""
    h = {name: hourly[name] for name in VARIABLES}
    h["time"] = [None] * hours
    return _parse({"hourly": h}, _utc_hour(start))


def _fetch_chunk(points: list[LatLon], start: datetime, end: datetime) -> dict[LatLon, Series]:
    params = {
        "latitude": ",".join(str(lat) for lat, _ in points),
        "longitude": ",".join(str(lon) for _, lon in points),
        **browser_query(start, end),
    }
    try:
        resp = requests.get(URL, params=params, timeout=TIMEOUT_S)
    except requests.RequestException as exc:
        raise ProviderError("Could not reach the weather service. Try again.") from exc
    if resp.status_code == 429:
        # Usually other apps sharing the host's outgoing IP used up the quota.
        reason = ""
        try:
            reason = resp.json().get("reason", "")
        except ValueError:
            pass
        log.warning("Open-Meteo refused the server (429): %s", reason or resp.text[:200])
        raise RateLimited()
    if resp.status_code != 200:
        reason = ""
        try:
            reason = resp.json().get("reason", "")
        except ValueError:
            pass
        raise ProviderError(f"The weather service returned an error. {reason}".strip())

    data = resp.json()
    items = data if isinstance(data, list) else [data]
    if len(items) != len(points):
        raise ProviderError("The weather service returned an unexpected response.")
    # Results come back in request order; key them by the point we asked for.
    return {p: _parse(item, start) for p, item in zip(points, items)}


def _parse(item: dict, start: datetime) -> Series:
    h = item["hourly"]

    def col(name: str) -> list[float]:
        return [v if v is not None else 0.0 for v in h.get(name, [])]

    wind, gust, rain, showers, snow = (col(n) for n in HOURLY_VARS.split(","))
    hours = [
        Weather(wind_mph=wind[i], gust_mph=max(gust[i], wind[i]), rain_in_hr=rain[i] + showers[i], snow_in_hr=snow[i])
        for i in range(len(h.get("time", [])))
    ]
    if not hours:
        raise ProviderError("The weather service returned no forecast for this time.")
    return Series(start=start, hours=hours)


def _utc_hour(dt: datetime) -> datetime:
    dt = dt.astimezone(timezone.utc)
    return dt.replace(minute=0, second=0, microsecond=0)


def hours_between(start: datetime, end: datetime) -> int:
    return int((_utc_hour(end) - _utc_hour(start)) / timedelta(hours=1))
