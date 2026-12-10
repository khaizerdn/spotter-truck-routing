"""Synthetic routes and weather so tests never call the real APIs."""

from routing.checkpoints import Step
from routing.clients.ors import OrsRoute
from routing.geometry import cumulative_miles


def line_route(points, mph=55.0) -> OrsRoute:
    """A route through `points` (lat, lon), densified, at constant speed."""
    dense = []
    for (a_lat, a_lon), (b_lat, b_lon) in zip(points, points[1:]):
        for k in range(20):
            t = k / 20
            dense.append((a_lat + t * (b_lat - a_lat), a_lon + t * (b_lon - a_lon)))
    dense.append(points[-1])
    miles = cumulative_miles(dense)[-1]
    hours = miles / mph
    return OrsRoute(points=dense, steps=[Step(0, len(dense) - 1, hours * 3600)], distance_mi=miles, duration_h=hours)
