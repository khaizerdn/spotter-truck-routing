"""Where the truck is, and when, along a route.

A route's travel time comes from the routing API step by step. Inside each
step the time is spread over the step's vertices in proportion to distance, so
a checkpoint's ETA follows the real road speeds (slow city streets, fast
interstate) instead of one average speed for the whole trip.

Assumption: the truck drives continuously (no rest breaks).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from .geometry import LatLon, cumulative_miles, interpolate, point_at

SPACINGS_MI = (10, 25, 50)

# A final checkpoint closer than this to the previous one is merged into it
# (the destination replaces it), so the last stretch is never a sliver.
MIN_LAST_GAP_MI = 1.0


@dataclass(frozen=True)
class Step:
    """One routing-API step: vertices start..end (inclusive) took `seconds`."""

    start: int
    end: int
    seconds: float


@dataclass(frozen=True)
class Timeline:
    points: list[LatLon]
    miles: list[float]  # cumulative miles at each vertex
    hours: list[float]  # cumulative driving hours at each vertex

    @property
    def total_miles(self) -> float:
        return self.miles[-1]

    @property
    def total_hours(self) -> float:
        return self.hours[-1]


@dataclass(frozen=True)
class Checkpoint:
    index: int
    mile: float  # distance from origin
    point: LatLon
    eta_hours: float  # driving hours after departure
    owned_miles: float  # route miles this checkpoint's weather stands for


def build_timeline(
    points: Sequence[LatLon],
    steps: Sequence[Step],
    total_miles: float | None = None,
) -> Timeline:
    """Cumulative miles and hours for every vertex.

    `total_miles` (the routing API's own distance) rescales the straight-line
    sum so distances match what the API reports.
    """
    miles = cumulative_miles(points)
    if total_miles and miles[-1] > 0:
        scale = total_miles / miles[-1]
        miles = [m * scale for m in miles]

    hours = [0.0] * len(points)
    for step in steps:
        a, b = step.start, step.end
        if b <= a:
            continue
        step_len = miles[b] - miles[a]
        base = hours[a]
        for i in range(a + 1, b + 1):
            if step_len > 0:
                share = (miles[i] - miles[a]) / step_len
            else:
                share = (i - a) / (b - a)
            hours[i] = base + share * step.seconds / 3600
    # Vertices not covered by any step keep the previous time (never go backwards).
    for i in range(1, len(hours)):
        hours[i] = max(hours[i], hours[i - 1])
    return Timeline(list(points), miles, hours)


def place_checkpoints(timeline: Timeline, spacing_mi: float) -> list[Checkpoint]:
    """A checkpoint at the origin, every `spacing_mi` miles, and the destination.

    Each checkpoint stands for the stretch from halfway back to the previous
    checkpoint to halfway on to the next one, so the owned miles add up to the
    route length exactly.
    """
    if spacing_mi <= 0:
        raise ValueError("spacing must be positive")
    total = timeline.total_miles
    marks = [0.0]
    m = spacing_mi
    while m < total:
        marks.append(m)
        m += spacing_mi
    if total - marks[-1] < MIN_LAST_GAP_MI and len(marks) > 1:
        marks[-1] = total
    elif marks[-1] != total:
        marks.append(total)

    out = []
    for i, mile in enumerate(marks):
        left = 0.0 if i == 0 else (marks[i - 1] + mile) / 2
        right = total if i == len(marks) - 1 else (mile + marks[i + 1]) / 2
        out.append(
            Checkpoint(
                index=i,
                mile=mile,
                point=point_at(timeline.points, timeline.miles, mile),
                eta_hours=interpolate(timeline.hours, timeline.miles, mile),
                owned_miles=right - left,
            )
        )
    return out
