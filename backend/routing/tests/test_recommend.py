import pytest

from routing.recommend import RouteScore, recommend
from routing.risk import Risk


def score(rid, hours=5.0, total=100.0, **miles):
    by_level = {Risk[name.upper()]: mi for name, mi in miles.items()}
    by_level.setdefault(Risk.LOW, total - sum(by_level.values()))
    return RouteScore(rid, total, hours, by_level)


def test_fewest_no_travel_miles_wins_first():
    a = score("a", no_travel=5)  # 5 No Travel miles, nothing else
    b = score("b", severe=60, high=30)
    rec = recommend([a, b])
    assert rec.ranking == ["b", "a"]
    assert rec.reason.startswith("Fewest No Travel miles")


def test_fewest_severe_miles():
    rec = recommend([score("a", severe=25), score("b", severe=10, high=80)])
    assert rec.ranking == ["b", "a"]
    assert rec.reason.startswith("Fewest Severe miles: 10 mi vs 25 mi")


def test_fewest_high_miles_when_severe_ties():
    rec = recommend([score("a", severe=10, high=30), score("b", severe=10, high=20, moderate=70)])
    assert rec.ranking == ["b", "a"]
    assert rec.reason.startswith("Fewest High miles")


def test_lowest_average_risk_when_severe_and_high_tie():
    a = score("a", hours=4, moderate=50)  # avg 0.5
    b = score("b", hours=6, moderate=20)  # avg 0.2
    rec = recommend([a, b])
    assert rec.ranking == ["b", "a"]
    assert rec.reason.startswith("Lowest average risk: 0.20 vs 0.50")


def test_diluted_average_does_not_beat_a_faster_route():
    # Same 25 Severe miles; the longer route's extra calm miles lower its
    # average (0.17 vs 0.20) but that is not a real difference: time decides.
    short = score("short", hours=10, total=375, severe=25)
    long = score("long", hours=12, total=450, severe=25)
    assert short.average_risk == pytest.approx(0.2)
    assert long.average_risk == pytest.approx(0.1667, abs=1e-3)
    rec = recommend([long, short])
    assert rec.ranking == ["short", "long"]
    assert rec.reason.startswith("Shortest travel time")


def test_shortest_time_breaks_full_tie():
    rec = recommend([score("slow", hours=6), score("fast", hours=4.5)])
    assert rec.ranking == ["fast", "slow"]
    assert rec.reason.startswith("Shortest travel time: 4.5 h vs 6.0 h")


def test_rounding_noise_does_not_decide():
    # 0.04 Severe miles of difference is noise: time should decide instead.
    rec = recommend([score("a", hours=5, severe=10.01), score("b", hours=4, severe=10.04)])
    assert rec.ranking == ["b", "a"]


def test_average_risk_is_distance_weighted():
    s = score("a", total=100, moderate=50, severe=10)  # (50*1 + 10*3) / 100
    assert s.average_risk == pytest.approx(0.8)


def test_all_routes_unsafe_flag():
    assert recommend([score("a", no_travel=1), score("b", no_travel=3)]).all_routes_unsafe
    assert not recommend([score("a", no_travel=1), score("b")]).all_routes_unsafe


def test_single_route():
    assert recommend([score("only")]).ranking == ["only"]


def test_empty_raises():
    with pytest.raises(ValueError):
        recommend([])


def test_average_within_margin_across_a_rounding_boundary():
    # The real Denver→Salt Lake City case: 0.137 vs 0.153 must still tie.
    a = score("a", hours=10.2, total=490, moderate=25, high=25)  # 75 / 490 = 0.153
    b = score("b", hours=11.2, total=549, moderate=25, high=25)  # 75 / 549 = 0.137
    assert recommend([b, a]).ranking == ["a", "b"]


def test_average_groups_are_transitive():
    # 0.00, 0.08, 0.16: the first two tie (time decides), the third is a
    # separate group even though it is within 0.1 of the second.
    a = score("a", hours=9, moderate=0)
    b = score("b", hours=5, moderate=8)
    c = score("c", hours=1, moderate=16)
    rec = recommend([a, b, c])
    assert rec.ranking == ["b", "a", "c"]
    assert rec.reason.startswith("Shortest travel time")


def test_reason_names_average_when_slower_route_wins_on_it():
    a = score("a", hours=9, moderate=0)
    c = score("c", hours=1, moderate=16)
    assert recommend([c, a]).reason.startswith("Lowest average risk")
