import pytest

from routing.risk import RAIN, SNOW, WIND, Risk, Weather, assess, wind_level

L, M, H, S, N = Risk.LOW, Risk.MODERATE, Risk.HIGH, Risk.SEVERE, Risk.NO_TRAVEL


@pytest.mark.parametrize(
    "mph, level",
    [(0, L), (24.9, L), (25, M), (34.9, M), (35, H), (44.9, H), (45, S), (54.9, S), (55, N), (80, N)],
)
def test_wind_thresholds(mph, level):
    assert WIND.classify(mph) == level


@pytest.mark.parametrize(
    "inches, level",
    [(0, L), (0.09, L), (0.10, M), (0.24, M), (0.25, H), (0.49, H), (0.50, S), (1.00, S), (1.01, N)],
)
def test_rain_thresholds(inches, level):
    assert RAIN.classify(inches) == level


@pytest.mark.parametrize(
    "inches, level",
    [(0, L), (0.49, L), (0.5, M), (0.99, M), (1.0, H), (1.99, H), (2.0, S), (3.0, S), (3.01, N)],
)
def test_snow_thresholds(inches, level):
    assert SNOW.classify(inches) == level


@pytest.mark.parametrize(
    "gust, load, level, by_load",
    [
        # ≥55 mph: No Travel for any load (the table already says so).
        (55, 0, N, False),
        (60, 50_000, N, False),
        # 45–54 mph: No Travel only above 30,000 lb.
        (45, 30_000, S, False),
        (45, 30_001, N, True),
        (54.9, 45_000, N, True),
        # 35–44 mph: Severe only above 40,000 lb.
        (35, 40_000, H, False),
        (35, 40_001, S, True),
        (44.9, 80_000, S, True),
        # Below 35 mph, load never matters.
        (34.9, 80_000, M, False),
        (10, 80_000, L, False),
    ],
)
def test_load_rules(gust, load, level, by_load):
    assert wind_level(gust, load) == (level, by_load)


def w(gust=0.0, rain=0.0, snow=0.0):
    return Weather(wind_mph=gust * 0.6, gust_mph=gust, rain_in_hr=rain, snow_in_hr=snow)


def test_assess_takes_the_worst_factor():
    result = assess(w(gust=30, rain=0.3, snow=0.6), load_lb=10_000)
    assert (result.level, result.factor) == (H, "rain")


def test_assess_all_low_has_no_factor():
    result = assess(w(gust=10, rain=0.01), load_lb=10_000)
    assert (result.level, result.factor, result.load_rule) == (L, "", False)


def test_assess_reports_load_rule():
    result = assess(w(gust=40), load_lb=45_000)
    assert (result.level, result.factor, result.load_rule) == (S, "wind", True)


def test_assess_load_rule_flag_only_when_wind_decides():
    # Wind is raised to Severe by the load, but snow is No Travel on its own.
    result = assess(w(gust=40, snow=3.5), load_lb=45_000)
    assert (result.level, result.factor, result.load_rule) == (N, "snow", False)


def test_assess_tie_prefers_wind_then_snow():
    assert assess(w(gust=36, rain=0.3, snow=1.5), load_lb=0).factor == "wind"
    assert assess(w(rain=0.3, snow=1.5), load_lb=0).factor == "snow"
