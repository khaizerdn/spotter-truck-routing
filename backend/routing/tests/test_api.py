"""End-to-end API tests with the routing and weather providers faked."""

from datetime import datetime, timedelta, timezone

import pytest
from django.core.cache import cache
from django.test import Client

from routing import alternatives, planner
from routing.clients import open_meteo
from routing.risk import Weather

from .fakes import line_route

DENVER = {"lat": 39.74, "lon": -104.99, "label": "Denver"}
SLC = {"lat": 40.76, "lon": -111.89, "label": "Salt Lake City"}


@pytest.fixture(autouse=True)
def fake_providers(monkeypatch):
    cache.clear()
    direct = line_route([(39.74, -104.99), (40.76, -111.89)], mph=55)
    north = line_route([(39.74, -104.99), (41.5, -108.4), (40.76, -111.89)], mph=55)
    south = line_route([(39.74, -104.99), (38.6, -108.4), (40.76, -111.89)], mph=55)
    monkeypatch.setattr(
        planner.alternatives, "find_routes", lambda o, d, load: alternatives.RouteSet([direct, north, south])
    )

    def fake_chunk(points, start, end):
        hours = int((end - start) / timedelta(hours=1)) + 1
        out = {}
        for lat, lon in points:
            # Gale-force gusts north of 41°N (the north route), calm elsewhere.
            gust = 50.0 if lat > 41.0 else 10.0
            out[(lat, lon)] = open_meteo.Series(start, [Weather(gust * 0.6, gust, 0.0, 0.0)] * hours)
        return out

    monkeypatch.setattr(open_meteo, "_fetch_chunk", fake_chunk)


def post(**overrides):
    body = {
        "origin": DENVER,
        "destination": SLC,
        "departure": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(),
        "load_lb": 35_000,
        "spacing_mi": 25,
        **overrides,
    }
    return Client().post("/api/routes/", body, content_type="application/json")


def test_plans_three_routes_and_avoids_the_windy_one():
    resp = post()
    assert resp.status_code == 200
    data = resp.json()
    routes = {r["id"]: r for r in data["routes"]}
    assert set(routes) == {"A", "B", "C"}
    # 50 mph gusts with 35,000 lb → No Travel on route B (the north detour).
    assert routes["B"]["summary"]["miles_by_level"]["No Travel"] > 0
    assert data["recommendation"]["route_id"] == "A"  # calm and fastest
    assert data["recommendation"]["ranking"][-1] == "B"
    assert routes["A"]["recommended"] and routes["A"]["rank"] == 1


def test_checkpoints_follow_spacing_and_eta():
    data = post(spacing_mi=50).json()
    cps = data["routes"][0]["checkpoints"]
    miles = [c["mile"] for c in cps]
    assert miles[:3] == [0, 50, 100]
    assert miles[-1] == data["routes"][0]["distance_mi"]
    etas = [c["eta_hours"] for c in cps]
    assert etas == sorted(etas)
    assert etas[-1] == pytest.approx(data["routes"][0]["duration_h"], abs=0.01)


def test_owned_miles_add_up():
    for r in post(spacing_mi=10).json()["routes"]:
        assert sum(r["summary"]["miles_by_level"].values()) == pytest.approx(r["distance_mi"], abs=0.5)


def test_heatmap_has_49_hours_per_cell():
    hm = post().json()["heatmap"]
    assert hm["hours"] == 49
    assert len(hm["cells"]) == len(hm["values"]["risk"]) > 0
    assert all(len(v) == 49 for v in hm["values"]["wind"])


def test_rejects_bad_input():
    resp = post(spacing_mi=30, load_lb=-1)
    assert resp.status_code == 400
    assert set(resp.json()["fields"]) == {"spacing_mi", "load_lb"}


def test_rejects_departure_beyond_forecast_range():
    far = (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()
    assert post(departure=far).status_code == 400


def test_geocode_short_query_returns_nothing():
    assert Client().get("/api/geocode/?q=da").json() == {"results": []}
