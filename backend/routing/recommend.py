"""Route ranking.

The brief's order is: fewest Severe miles, fewest High miles, lowest average
risk, shortest travel time. It does not mention No Travel, so (decided with the
author) fewest No Travel miles is checked first: a route that crosses a No
Travel stretch can never beat one that does not.

Miles are compared at 0.1 mi, so rounding noise never decides the winner.

Average risk only counts when it differs by at least AVERAGE_RISK_MARGIN
(decided with the author). A distance-weighted average falls whenever a route
adds calm miles, so a much longer route crossing exactly the same bad weather
would otherwise win on a 0.14 vs 0.15 average. Routes within the margin of the
lowest average form a group that is ordered by travel time; a real difference
(0.2 vs 0.5) still decides.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from itertools import groupby

from .risk import Risk

AVERAGE_RISK_MARGIN = 0.1


@dataclass(frozen=True)
class RouteScore:
    route_id: str
    total_miles: float
    duration_hours: float
    miles_by_level: dict[Risk, float] = field(default_factory=dict)

    def miles(self, level: Risk) -> float:
        return self.miles_by_level.get(level, 0.0)

    @property
    def average_risk(self) -> float:
        """Distance-weighted mean level, 0 (Low) to 4 (No Travel)."""
        if self.total_miles <= 0:
            return 0.0
        return sum(int(lvl) * mi for lvl, mi in self.miles_by_level.items()) / self.total_miles

    def miles_key(self) -> tuple[float, float, float]:
        return (
            round(self.miles(Risk.NO_TRAVEL), 1),
            round(self.miles(Risk.SEVERE), 1),
            round(self.miles(Risk.HIGH), 1),
        )


@dataclass(frozen=True)
class Recommendation:
    ranking: list[str]  # route ids, best first
    reason: str
    all_routes_unsafe: bool  # every route has No Travel miles


def rank(scores: Sequence[RouteScore]) -> list[RouteScore]:
    ranked: list[RouteScore] = []
    by_miles = sorted(scores, key=RouteScore.miles_key)  # stable: ties keep input order
    for _, group in groupby(by_miles, key=RouteScore.miles_key):
        remaining = sorted(group, key=lambda s: s.average_risk)
        while remaining:
            floor = remaining[0].average_risk
            close = [s for s in remaining if s.average_risk - floor < AVERAGE_RISK_MARGIN]
            ranked += sorted(close, key=lambda s: s.duration_hours)
            remaining = [s for s in remaining if s not in close]
    return ranked


def recommend(scores: Sequence[RouteScore]) -> Recommendation:
    if not scores:
        raise ValueError("no routes to rank")
    ranked = rank(scores)
    return Recommendation(
        ranking=[s.route_id for s in ranked],
        reason=_reason(ranked),
        all_routes_unsafe=all(s.miles(Risk.NO_TRAVEL) > 0.05 for s in ranked),
    )


_MILES_CRITERIA = (
    ("Fewest No Travel miles", Risk.NO_TRAVEL),
    ("Fewest Severe miles", Risk.SEVERE),
    ("Fewest High miles", Risk.HIGH),
)


def _reason(ranked: Sequence[RouteScore]) -> str:
    """Name the criterion that put the winner ahead of the runner-up."""
    if len(ranked) < 2:
        return "Only route available."
    best, runner = ranked[0], ranked[1]
    for i, (label, level) in enumerate(_MILES_CRITERIA):
        if best.miles_key()[i] != runner.miles_key()[i]:
            return f"{label}: {best.miles(level):.0f} mi vs {runner.miles(level):.0f} mi on the next best route."
    same = " (same No Travel, Severe and High miles)"
    if runner.average_risk - best.average_risk >= AVERAGE_RISK_MARGIN or best.duration_hours > runner.duration_hours:
        # A separate average-risk group (the runner can even be faster).
        return (
            f"Lowest average risk: {best.average_risk:.2f} vs {runner.average_risk:.2f} "
            f"on the next best route{same}."
        )
    if best.duration_hours < runner.duration_hours:
        return (
            f"Shortest travel time: {best.duration_hours:.1f} h vs {runner.duration_hours:.1f} h "
            f"on the next best route{same}, average risk within {AVERAGE_RISK_MARGIN}."
        )
    return "Tied with the next best route on every criterion."
