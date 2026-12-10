"""Small geometry helpers. Coordinates are (lat, lon) tuples in degrees."""

from __future__ import annotations

import bisect
import math
from collections.abc import Sequence

EARTH_RADIUS_MI = 3958.7613
METERS_PER_MILE = 1609.344

LatLon = tuple[float, float]


def haversine_mi(a: LatLon, b: LatLon) -> float:
    lat1, lon1 = map(math.radians, a)
    lat2, lon2 = map(math.radians, b)
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(h))


def cumulative_miles(points: Sequence[LatLon]) -> list[float]:
    out = [0.0]
    for a, b in zip(points, points[1:]):
        out.append(out[-1] + haversine_mi(a, b))
    return out


def interpolate(values: Sequence[float], cum: Sequence[float], at: float) -> float:
    """Linear interpolation of `values` (one per vertex) at distance `at`."""
    i = _segment_index(cum, at)
    span = cum[i + 1] - cum[i]
    t = 0.0 if span == 0 else (at - cum[i]) / span
    return values[i] + t * (values[i + 1] - values[i])


def point_at(points: Sequence[LatLon], cum: Sequence[float], at: float) -> LatLon:
    """The point `at` miles along the line (straight-line between vertices)."""
    i = _segment_index(cum, at)
    span = cum[i + 1] - cum[i]
    t = 0.0 if span == 0 else (at - cum[i]) / span
    (lat1, lon1), (lat2, lon2) = points[i], points[i + 1]
    return (lat1 + t * (lat2 - lat1), lon1 + t * (lon2 - lon1))


def slice_line(points: Sequence[LatLon], cum: Sequence[float], start: float, end: float) -> list[LatLon]:
    """The part of the line between two distances, with interpolated ends."""
    first = point_at(points, cum, start)
    last = point_at(points, cum, end)
    lo = bisect.bisect_right(cum, start)
    hi = bisect.bisect_left(cum, end)
    return [first, *points[lo:hi], last]


def _segment_index(cum: Sequence[float], at: float) -> int:
    if len(cum) < 2:
        raise ValueError("need at least two vertices")
    i = bisect.bisect_right(cum, at) - 1
    return min(max(i, 0), len(cum) - 2)


def simplify(points: Sequence[LatLon], tolerance_deg: float = 0.0004) -> list[LatLon]:
    """Douglas–Peucker simplification (iterative). ~0.0004° ≈ 40 m."""
    n = len(points)
    if n < 3:
        return list(points)
    keep = [False] * n
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    tol2 = tolerance_deg**2
    while stack:
        lo, hi = stack.pop()
        (ay, ax), (by, bx) = points[lo], points[hi]
        dx, dy = bx - ax, by - ay
        seg2 = dx * dx + dy * dy
        best, best_d = -1, tol2
        for i in range(lo + 1, hi):
            py, px = points[i]
            if seg2 == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg2))
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best_d:
                best, best_d = i, d
        if best != -1:
            keep[best] = True
            stack.append((lo, best))
            stack.append((best, hi))
    return [p for p, k in zip(points, keep) if k]


def resample(points: Sequence[LatLon], cum: Sequence[float], step_mi: float) -> list[LatLon]:
    """Points every `step_mi` miles along the line, including both ends."""
    total = cum[-1]
    n = max(1, math.ceil(total / step_mi))
    return [point_at(points, cum, total * k / n) for k in range(n + 1)]
