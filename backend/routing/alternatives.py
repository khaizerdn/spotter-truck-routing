"""Three distinct truck routes between two places.

ORS computes alternative routes only for trips up to 100 km. For longer trips
we ask for the direct route plus a few "detour" routes forced through a via
point pushed sideways from the trip's midpoint, then keep the detours that are
genuinely different roads and not absurdly slower.
"""

from __future__ import annotations

import math
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from .clients import ors
from .clients.errors import ProviderError
from .geometry import LatLon, cumulative_miles, haversine_mi, resample

TARGET = 3
# Straight-line distance under which ORS's own alternatives are tried. ORS
# checks the *route* distance against 100 km, so stay well below it.
NATIVE_MAX_STRAIGHT_MI = 45
# Sideways offsets of the via point, as a fraction of the straight-line length.
DETOUR_OFFSETS = (0.18, -0.18, 0.25, -0.25, 0.35, -0.35)
MAX_SHARED = 0.8  # a detour sharing more than this with a kept route is a duplicate
MAX_SLOWDOWN = 1.6  # a detour more than this × the fastest route's time is dropped
# A via point that lands off the natural road makes the route loop back on
# itself. Detours that backtrack more than this share of the trip length are
# used only when no cleaner detour is left. (Measured: clean routes stay under
# ~0.04, visible loops are 0.05–0.08.)
CLEAN_BACKTRACK = 0.04

Router = Callable[..., list[ors.OrsRoute]]


@dataclass
class RouteSet:
    routes: list[ors.OrsRoute]
    warnings: list[str] = field(default_factory=list)


def find_routes(origin: LatLon, destination: LatLon, load_lb: float, router: Router | None = None) -> RouteSet:
    router = router or ors.directions
    straight = haversine_mi(origin, destination)
    if straight < 0.5:
        raise ProviderError("Origin and destination are the same place.", 422)

    kept: list[ors.OrsRoute] = []
    if straight <= NATIVE_MAX_STRAIGHT_MI:
        try:
            kept = router([origin, destination], load_lb, alternatives=TARGET)
        except ors.AlternativesUnavailable:
            kept = []
        kept = _dedupe(kept)
    if len(kept) >= TARGET:
        return RouteSet(kept[:TARGET])

    via_points = [_offset_midpoint(origin, destination, f) for f in DETOUR_OFFSETS]
    jobs: list[list[LatLon]] = [[origin, v, destination] for v in via_points]
    if not kept:
        jobs.insert(0, [origin, destination])

    with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
        futures = [pool.submit(router, wp, load_lb) for wp in jobs]
        results: list[ors.OrsRoute | None] = []
        for i, fut in enumerate(futures):
            if i == 0 and not kept:
                # The direct route must succeed: its error (rate limit, no
                # road nearby…) is the one the user needs to see.
                direct = fut.result()
                if not direct:
                    raise ProviderError("No truck route was found between these places.", 422)
                kept = [direct[0]]
                continue
            try:
                found = fut.result()
            except ProviderError:
                found = []  # a failed detour is simply not offered
            results.append(found[0] if found else None)

    fastest = min(r.duration_h for r in kept)
    # Clean detours first (fastest first), then loopy ones as a last resort.
    candidates = sorted(
        (r for r in results if r is not None),
        key=lambda r: (backtrack(r, origin, destination) > CLEAN_BACKTRACK, r.duration_h),
    )
    for cand in candidates:
        if len(kept) >= TARGET:
            break
        if cand.duration_h > MAX_SLOWDOWN * fastest:
            continue
        if all(shared_fraction(cand, k) <= MAX_SHARED for k in kept):
            kept.append(cand)

    warnings = []
    if len(kept) < TARGET:
        warnings.append(
            f"Only {len(kept)} distinct truck route{'s' if len(kept) != 1 else ''} found for this trip; "
            "the other options were the same roads or far slower."
        )
    return RouteSet(kept, warnings)


def backtrack(route: ors.OrsRoute, origin: LatLon, destination: LatLon) -> float:
    """How far the route travels *away* from the destination, as a share of
    the straight-line trip length (0 = always making progress)."""
    lat0 = math.radians((origin[0] + destination[0]) / 2)
    kx = math.cos(lat0)
    ax, ay = (destination[1] - origin[1]) * kx, destination[0] - origin[0]
    length = math.hypot(ax, ay)
    if length == 0:
        return 0.0
    ux, uy = ax / length, ay / length
    pts = resample(route.points, cumulative_miles(route.points), 1.0)
    progress = [((lon - origin[1]) * kx * ux + (lat - origin[0]) * uy) / length for lat, lon in pts]
    return sum(max(0.0, a - b) for a, b in zip(progress, progress[1:]))


def _dedupe(routes: list[ors.OrsRoute]) -> list[ors.OrsRoute]:
    kept: list[ors.OrsRoute] = []
    for r in routes:
        if all(shared_fraction(r, k) <= MAX_SHARED for k in kept):
            kept.append(r)
    return kept


def _offset_midpoint(a: LatLon, b: LatLon, fraction: float) -> LatLon:
    """The midpoint of a→b pushed sideways by `fraction` of the a→b length."""
    lat0 = math.radians((a[0] + b[0]) / 2)
    kx = math.cos(lat0)  # degrees of longitude are shorter away from the equator
    ax, ay = a[1] * kx, a[0]
    bx, by = b[1] * kx, b[0]
    dx, dy = bx - ax, by - ay
    length = math.hypot(dx, dy)
    mx, my = (ax + bx) / 2, (ay + by) / 2
    # Unit vector perpendicular to a→b, to the left of travel.
    px, py = -dy / length, dx / length
    vx, vy = mx + px * fraction * length, my + py * fraction * length
    return (vy, vx / kx)


_CELL_DEG = 0.01  # ≈ 1 km


def _cells(route: ors.OrsRoute, step_mi: float) -> set[tuple[int, int]]:
    pts = resample(route.points, cumulative_miles(route.points), step_mi)
    return {(round(lat / _CELL_DEG), round(lon / _CELL_DEG)) for lat, lon in pts}


def shared_fraction(a: ors.OrsRoute, b: ors.OrsRoute) -> float:
    """Share of route `a` (sampled every mile) that runs within ~1 km of `b`."""
    a_cells = _cells(a, 1.0)
    b_cells = _cells(b, 0.25)
    near = {(x + dx, y + dy) for x, y in b_cells for dx in (-1, 0, 1) for dy in (-1, 0, 1)}
    return sum(1 for c in a_cells if c in near) / len(a_cells) if a_cells else 1.0
