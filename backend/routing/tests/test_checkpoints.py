import pytest

from routing.checkpoints import Step, Timeline, build_timeline, place_checkpoints
from routing.geometry import cumulative_miles


def straight_timeline(total_miles: float, mph: float = 50.0) -> Timeline:
    """A synthetic straight route with one vertex per mile at constant speed."""
    n = int(total_miles)
    miles = [float(i) for i in range(n + 1)]
    if miles[-1] != total_miles:
        miles.append(total_miles)
    points = [(0.0, m / 69.0) for m in miles]
    hours = [m / mph for m in miles]
    return Timeline(points, miles, hours)


def test_checkpoints_every_25_miles_plus_destination():
    cps = place_checkpoints(straight_timeline(110), 25)
    assert [c.mile for c in cps] == [0, 25, 50, 75, 100, 110]


@pytest.mark.parametrize("spacing", [10, 25, 50])
def test_owned_miles_add_up_to_route_length(spacing):
    cps = place_checkpoints(straight_timeline(237.4), spacing)
    assert sum(c.owned_miles for c in cps) == pytest.approx(237.4)


def test_owned_miles_are_halfway_to_neighbours():
    cps = place_checkpoints(straight_timeline(60), 25)  # marks 0, 25, 50, 60
    assert [c.owned_miles for c in cps] == pytest.approx([12.5, 25, 17.5, 5])


def test_tiny_last_gap_merges_into_destination():
    cps = place_checkpoints(straight_timeline(50.4), 25)
    assert [c.mile for c in cps] == pytest.approx([0, 25, 50.4])


def test_route_shorter_than_spacing_has_origin_and_destination():
    cps = place_checkpoints(straight_timeline(7), 10)
    assert [c.mile for c in cps] == [0, 7]


def test_eta_follows_timeline():
    cps = place_checkpoints(straight_timeline(100, mph=50), 50)
    assert [c.eta_hours for c in cps] == pytest.approx([0, 1, 2])


def test_build_timeline_uses_step_speeds():
    # Four vertices one degree of longitude apart on the equator (~69 mi each).
    points = [(0.0, 0.0), (0.0, 1.0), (0.0, 2.0), (0.0, 3.0)]
    # A slow first step (vertex 0→1, 2 h) then a fast step (1→3, 2 h total).
    tl = build_timeline(points, [Step(0, 1, 7200), Step(1, 3, 7200)])
    assert tl.hours == pytest.approx([0, 2, 3, 4])
    # A third of the way by distance is already half the trip by time.
    cps = place_checkpoints(tl, tl.total_miles / 3)
    assert [c.eta_hours for c in cps] == pytest.approx([0, 2, 3, 4])


def test_build_timeline_rescales_to_api_distance():
    points = [(0.0, 0.0), (0.0, 1.0)]
    tl = build_timeline(points, [Step(0, 1, 3600)], total_miles=80)
    assert tl.total_miles == pytest.approx(80)
    assert cumulative_miles(points)[-1] != pytest.approx(80)


def test_build_timeline_never_goes_backwards_with_gaps():
    points = [(0.0, 0.0), (0.0, 1.0), (0.0, 2.0)]
    tl = build_timeline(points, [Step(0, 1, 3600)])  # vertex 2 has no step
    assert tl.hours == pytest.approx([0, 1, 1])
