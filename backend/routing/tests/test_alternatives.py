import pytest

from routing.alternatives import backtrack, find_routes, shared_fraction
from routing.clients.errors import ProviderError
from routing.clients.ors import AlternativesUnavailable

from .fakes import line_route

DENVER = (39.74, -104.99)
SLC = (40.76, -111.89)


def detour_router(slow_via=False, fail_via=False):
    """Direct calls get a straight line; via calls go through the via point."""
    calls = []

    def router(waypoints, load_lb, alternatives=0):
        calls.append((len(waypoints), alternatives))
        if alternatives:
            raise AlternativesUnavailable()
        if len(waypoints) == 3:
            if fail_via:
                raise ProviderError("no route")
            return [line_route(waypoints, mph=20 if slow_via else 50)]
        return [line_route(waypoints, mph=55)]

    router.calls = calls
    return router


def test_long_trip_uses_detours_and_returns_three_distinct_routes():
    router = detour_router()
    result = find_routes(DENVER, SLC, 30_000, router=router)
    assert len(result.routes) == 3
    assert result.warnings == []
    # The fastest (direct) route is always first.
    assert result.routes[0].duration_h == min(r.duration_h for r in result.routes)
    for i, a in enumerate(result.routes):
        for b in result.routes[i + 1 :]:
            assert shared_fraction(a, b) <= 0.8
    # No native-alternatives call for a long trip: 1 direct + 6 detours.
    assert sorted(router.calls) == [(2, 0)] + [(3, 0)] * 6


def test_too_slow_detours_are_dropped_with_a_warning():
    result = find_routes(DENVER, SLC, 30_000, router=detour_router(slow_via=True))
    assert len(result.routes) == 1
    assert "Only 1 distinct truck route" in result.warnings[0]


def test_failed_detours_are_skipped():
    result = find_routes(DENVER, SLC, 30_000, router=detour_router(fail_via=True))
    assert len(result.routes) == 1


def test_short_trip_uses_native_alternatives():
    a = line_route([(32.78, -96.80), (32.75, -97.33)])
    b = line_route([(32.78, -96.80), (32.95, -97.05), (32.75, -97.33)])
    c = line_route([(32.78, -96.80), (32.55, -97.05), (32.75, -97.33)])

    def router(waypoints, load_lb, alternatives=0):
        assert alternatives == 3
        return [a, b, c]

    assert find_routes((32.78, -96.80), (32.75, -97.33), 30_000, router=router).routes == [a, b, c]


def test_same_place_is_rejected():
    with pytest.raises(ProviderError):
        find_routes(DENVER, DENVER, 30_000, router=detour_router())


def test_shared_fraction_identical_and_disjoint():
    a = line_route([DENVER, SLC])
    far = line_route([(DENVER[0] + 2, DENVER[1]), (SLC[0] + 2, SLC[1])])
    assert shared_fraction(a, a) == 1.0
    assert shared_fraction(a, far) == 0.0


def test_backtrack_measures_loops():
    straight = line_route([DENVER, SLC])
    # Goes 40% of the way, comes back 20%, then carries on.
    mid = (DENVER[0] + 0.4 * (SLC[0] - DENVER[0]), DENVER[1] + 0.4 * (SLC[1] - DENVER[1]))
    back = (DENVER[0] + 0.2 * (SLC[0] - DENVER[0]) + 0.3, DENVER[1] + 0.2 * (SLC[1] - DENVER[1]))
    loopy = line_route([DENVER, mid, back, SLC])
    assert backtrack(straight, DENVER, SLC) == 0
    assert backtrack(loopy, DENVER, SLC) == pytest.approx(0.2, abs=0.03)


def test_loopy_detour_loses_to_a_clean_one_even_if_faster():
    direct = line_route([DENVER, SLC], mph=60)
    clean = line_route([DENVER, (42.0, -108.4), SLC], mph=50)
    mid = (40.1, -107.4)
    loopy = line_route([DENVER, (38.5, -107.0), mid, (37.9, -105.9), (38.4, -109.0), SLC], mph=80)
    other = line_route([DENVER, (43.0, -108.4), SLC], mph=45)

    def router(waypoints, load_lb, alternatives=0):
        if alternatives:
            raise AlternativesUnavailable()
        if len(waypoints) == 2:
            return [direct]
        lat = waypoints[1][0]
        return [loopy if lat < 40 else clean if lat < 41.5 else other]

    routes = find_routes(DENVER, SLC, 30_000, router=router).routes
    assert routes[0] is direct
    assert loopy not in routes[:2]
