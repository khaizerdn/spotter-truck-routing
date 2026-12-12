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


# ---- Browser-fetched weather (server refused by Open-Meteo) -------------------


@pytest.fixture
def server_refused(monkeypatch):
    """Open-Meteo answers the server with 429, as on shared hosting IPs."""

    def refuse(points, start, end):
        raise open_meteo.RateLimited()

    monkeypatch.setattr(open_meteo, "_fetch_chunk", refuse)


def browser_weather(needs, gust=10.0):
    """What the browser posts back: Open-Meteo `hourly` objects for each point."""
    start = datetime.fromisoformat(needs["start"].replace("Z", "+00:00"))
    end = datetime.fromisoformat(needs["end"].replace("Z", "+00:00"))
    hours = int((end - start) / timedelta(hours=1)) + 1
    hourly = {
        "wind_speed_10m": [gust * 0.6] * hours,
        "wind_gusts_10m": [gust] * hours,
        "rain": [0.0] * hours,
        "showers": [None] * hours,  # Open-Meteo sends nulls; treated as 0
        "snowfall": [0.0] * hours,
    }
    return {"start": needs["start"], "end": needs["end"], "points": needs["points"], "hourly": [hourly] * len(needs["points"])}


def test_asks_the_browser_for_weather_when_the_server_is_refused(server_refused):
    resp = post()
    assert resp.status_code == 200
    needs = resp.json()["needs_weather"]
    assert len(needs["points"]) > 50
    assert needs["query"]["hourly"] == open_meteo.HOURLY_VARS
    assert needs["query"]["start_hour"].endswith(":00")


def test_plans_with_browser_weather(server_refused):
    needs = post().json()["needs_weather"]
    resp = post(weather=browser_weather(needs, gust=50.0))
    assert resp.status_code == 200
    data = resp.json()
    assert {r["id"] for r in data["routes"]} == {"A", "B", "C"}
    # 50 mph gusts everywhere at 35,000 lb: every checkpoint is No Travel.
    assert all(cp["level"] == "No Travel" for r in data["routes"] for cp in r["checkpoints"])
    assert data["recommendation"]["all_routes_unsafe"]


def test_browser_weather_is_not_shared_with_other_requests(server_refused):
    needs = post().json()["needs_weather"]
    assert post(weather=browser_weather(needs)).status_code == 200
    # A request without forecasts must not reuse what another browser sent.
    assert "needs_weather" in post().json()


def test_browser_mode_skips_the_server_call(settings, monkeypatch):
    settings.WEATHER_SOURCE = "browser"

    def must_not_call(*args):
        raise AssertionError("server fetched weather in browser mode")

    monkeypatch.setattr(open_meteo, "_fetch_chunk", must_not_call)
    assert "needs_weather" in post().json()


def test_rejects_browser_weather_for_other_hours(server_refused):
    needs = post().json()["needs_weather"]
    shifted = browser_weather(needs)  # same points, but one hour later than this trip needs
    shifted["start"] = (datetime.fromisoformat(needs["start"].replace("Z", "+00:00")) + timedelta(hours=1)).isoformat()
    shifted["end"] = (datetime.fromisoformat(needs["end"].replace("Z", "+00:00")) + timedelta(hours=1)).isoformat()
    assert post(weather=shifted).status_code == 409


@pytest.mark.parametrize(
    "break_it",
    [
        lambda w: w["hourly"][0].update(wind_gusts_10m=[1e9] * len(w["hourly"][0]["rain"])),  # out of range
        lambda w: w["hourly"][0].update(rain=[0.0]),  # wrong length
        lambda w: w["hourly"][0].pop("snowfall"),  # missing variable
        lambda w: w["points"].pop(),  # points/hourly length differ
        lambda w: w.update(start="yesterday"),  # not a time
    ],
)
def test_rejects_malformed_browser_weather(server_refused, break_it):
    needs = post().json()["needs_weather"]
    w = browser_weather(needs)
    w["hourly"] = [dict(h) for h in w["hourly"]]
    break_it(w)
    assert post(weather=w).status_code == 400


def test_missing_browser_points_report_busy_weather_service(server_refused):
    needs = post().json()["needs_weather"]
    w = browser_weather(needs)
    w["points"], w["hourly"] = w["points"][:5], w["hourly"][:5]
    resp = post(weather=w)
    assert resp.status_code == 503
    assert "busy" in resp.json()["error"]
