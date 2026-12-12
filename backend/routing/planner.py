"""Plan a trip: routes → checkpoints → weather → risk → recommendation → heatmap.

This is the only module that talks to the API clients; everything it calls
below that (risk, checkpoints, recommend, corridor) is pure and unit-tested.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from django.conf import settings
from django.core.cache import cache

from . import alternatives
from .checkpoints import Checkpoint, Timeline, build_timeline, place_checkpoints
from .clients import open_meteo
from .clients.ors import OrsRoute
from .corridor import Grid, build_grid
from .geometry import LatLon, simplify, slice_line
from .recommend import RouteScore, recommend
from .risk import Assessment, Risk, assess, rules_summary

HEATMAP_HOURS = 48
ROUTE_CACHE_S = 60 * 60
ROUTE_NAMES = "ABC"


@dataclass(frozen=True)
class TripRequest:
    origin: LatLon
    destination: LatLon
    departure: datetime  # timezone-aware
    load_lb: float
    spacing_mi: int
    # Forecasts fetched by the browser after a `needs_weather` reply (validated
    # by TripSerializer): {"start", "end", "points": [(lat, lon)], "hourly": [{...}]}.
    weather: dict | None = None


class WeatherWindowMismatch(Exception):
    """The browser's forecasts cover different hours than this plan needs."""


def plan_trip(req: TripRequest) -> dict:
    """The full plan, or `{"needs_weather": ...}` when the server could not get
    the forecasts itself and the browser should fetch them (see open_meteo)."""
    route_set = _routes(req.origin, req.destination, req.load_lb)
    timelines = [build_timeline(r.points, r.steps, r.distance_mi) for r in route_set.routes]
    checkpoints = [place_checkpoints(tl, req.spacing_mi) for tl in timelines]
    grid = build_grid([tl.points for tl in timelines])

    depart_hour = req.departure.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    longest = max(r.duration_h for r in route_set.routes)
    window_hours = max(HEATMAP_HOURS, math.ceil(longest + (req.departure - depart_hour) / timedelta(hours=1)) + 1)
    weather_points = [cp.point for cps in checkpoints for cp in cps] + [c.center for c in grid.cells]
    window_end = depart_hour + timedelta(hours=window_hours)
    try:
        weather = open_meteo.fetch(
            weather_points,
            depart_hour,
            window_end,
            provided=_browser_series(req.weather, depart_hour, window_end),
            server_fetch=settings.WEATHER_SOURCE != "browser",
        )
    except open_meteo.RateLimited as exc:
        if req.weather is not None:
            raise  # the browser already sent forecasts; don't loop
        return {
            "needs_weather": {
                "points": [list(p) for p in exc.missing],
                "start": _iso(depart_hour),
                "end": _iso(window_end),
                "query": open_meteo.browser_query(depart_hour, window_end),
            }
        }

    routes_out, scores = [], []
    for i, (route, tl, cps) in enumerate(zip(route_set.routes, timelines, checkpoints)):
        route_id = ROUTE_NAMES[i]
        assessed = []
        for cp in cps:
            when = req.departure + timedelta(hours=cp.eta_hours)
            w = weather[open_meteo.snap(cp.point)].at(when)
            assessed.append((cp, when, w, assess(w, req.load_lb)))
        score = _score(route_id, route, assessed)
        scores.append(score)
        routes_out.append(_route_json(route_id, route, tl, req, assessed, score))

    rec = recommend(scores)
    rank = {rid: i + 1 for i, rid in enumerate(rec.ranking)}
    for r in routes_out:
        r["rank"] = rank[r["id"]]
        r["recommended"] = r["id"] == rec.ranking[0]

    warnings = list(route_set.warnings)
    if rec.all_routes_unsafe:
        warnings.append(
            "Every route crosses No Travel conditions at this departure time. "
            "Use the forecast slider to look for a safer window."
        )

    return {
        "departure": _iso(req.departure),
        "load_lb": req.load_lb,
        "spacing_mi": req.spacing_mi,
        "routes": routes_out,
        "recommendation": {
            "route_id": rec.ranking[0],
            "ranking": rec.ranking,
            "reason": rec.reason,
            "all_routes_unsafe": rec.all_routes_unsafe,
        },
        "heatmap": _heatmap_json(grid, weather, depart_hour, req.load_lb),
        "rules": rules_summary(),
        "warnings": warnings,
        "meta": {"weather_locations": len({open_meteo.snap(p) for p in weather_points})},
    }


def _browser_series(weather: dict | None, start: datetime, end: datetime) -> dict | None:
    """Series keyed by snapped point from the browser's forecasts, if any."""
    if weather is None:
        return None
    if weather["start"] != start or weather["end"] != end:
        raise WeatherWindowMismatch()
    hours = open_meteo.hours_between(start, end) + 1
    return {
        open_meteo.snap(tuple(p)): open_meteo.parse_hourly(h, start, hours)
        for p, h in zip(weather["points"], weather["hourly"])
    }


def _routes(origin: LatLon, destination: LatLon, load_lb: float) -> alternatives.RouteSet:
    """Routes depend on the load (weight-restricted roads), so it is part of the key."""
    key = "routes:{:.4f}:{:.4f}:{:.4f}:{:.4f}:{}".format(*origin, *destination, int(load_lb // 5000))
    cached = cache.get(key)
    if cached is None:
        cached = alternatives.find_routes(origin, destination, load_lb)
        cache.set(key, cached, ROUTE_CACHE_S)
    return cached


def _score(route_id: str, route: OrsRoute, assessed) -> RouteScore:
    by_level: dict[Risk, float] = {}
    for cp, _, _, a in assessed:
        by_level[a.level] = by_level.get(a.level, 0.0) + cp.owned_miles
    return RouteScore(route_id, route.distance_mi, route.duration_h, by_level)


def _route_json(route_id, route: OrsRoute, tl: Timeline, req: TripRequest, assessed, score: RouteScore) -> dict:
    return {
        "id": route_id,
        "name": f"Route {route_id}",
        "distance_mi": round(route.distance_mi, 1),
        "duration_h": round(route.duration_h, 2),
        "arrival": _iso(req.departure + timedelta(hours=route.duration_h)),
        "geometry": _coords(simplify(tl.points)),
        "segments": _risk_segments(tl, assessed),
        "checkpoints": [_checkpoint_json(cp, when, w, a) for cp, when, w, a in assessed],
        "summary": {
            "miles_by_level": {lvl.label: round(score.miles(lvl), 1) for lvl in Risk},
            "average_risk": round(score.average_risk, 2),
            "worst_level": max((a.level for *_, a in assessed), default=Risk.LOW).label,
        },
    }


def _risk_segments(tl: Timeline, assessed) -> list[dict]:
    """The route cut into stretches of equal risk, for colouring the selected route."""
    out: list[dict] = []
    bounds = []
    for i, (cp, *_, a) in enumerate(assessed):
        prev_mile = assessed[i - 1][0].mile if i else 0.0
        next_mile = assessed[i + 1][0].mile if i + 1 < len(assessed) else tl.total_miles
        start = 0.0 if i == 0 else (prev_mile + cp.mile) / 2
        end = tl.total_miles if i + 1 == len(assessed) else (cp.mile + next_mile) / 2
        if bounds and bounds[-1][2] == a.level:
            bounds[-1][1] = end
        else:
            bounds.append([start, end, a.level])
    for start, end, level in bounds:
        if end - start <= 0:
            continue
        out.append({"level": level.label, "coords": _coords(simplify(slice_line(tl.points, tl.miles, start, end)))})
    return out


def _checkpoint_json(cp: Checkpoint, when: datetime, w, a: Assessment) -> dict:
    return {
        "index": cp.index,
        "mile": round(cp.mile, 1),
        "lat": round(cp.point[0], 5),
        "lon": round(cp.point[1], 5),
        "eta": _iso(when),
        "eta_hours": round(cp.eta_hours, 2),
        "forecast_hour": _iso(_nearest_hour(when)),
        "level": a.level.label,
        "factor": a.factor,
        "load_rule": a.load_rule,
        "weather": {
            "wind_mph": round(w.wind_mph, 1),
            "gust_mph": round(w.gust_mph, 1),
            "rain_in_hr": round(w.rain_in_hr, 3),
            "snow_in_hr": round(w.snow_in_hr, 2),
        },
    }


def _heatmap_json(grid: Grid, weather, depart_hour: datetime, load_lb: float) -> dict:
    """Per cell, HEATMAP_HOURS + 1 hourly values starting at the departure hour."""
    hours = [depart_hour + timedelta(hours=h) for h in range(HEATMAP_HOURS + 1)]
    risk, gust, rain, snow = [], [], [], []
    for cell in grid.cells:
        series = weather[open_meteo.snap(cell.center)]
        ws = [series.at(t) for t in hours]
        risk.append([int(assess(w, load_lb).level) for w in ws])
        gust.append([round(w.gust_mph, 1) for w in ws])
        rain.append([round(w.rain_in_hr, 3) for w in ws])
        snow.append([round(w.snow_in_hr, 2) for w in ws])
    return {
        "bounds": {"south": grid.south, "west": grid.west, "north": grid.north, "east": grid.east},
        "rows": grid.rows,
        "cols": grid.cols,
        "start": _iso(depart_hour),
        "hours": HEATMAP_HOURS + 1,
        "cells": [[c.row, c.col] for c in grid.cells],
        "values": {"risk": risk, "wind": gust, "rain": rain, "snow": snow},
    }


def _nearest_hour(dt: datetime) -> datetime:
    dt = dt.astimezone(timezone.utc)
    base = dt.replace(minute=0, second=0, microsecond=0)
    return base + timedelta(hours=1) if dt - base >= timedelta(minutes=30) else base


def _coords(points: list[LatLon]) -> list[list[float]]:
    return [[round(lat, 5), round(lon, 5)] for lat, lon in points]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
