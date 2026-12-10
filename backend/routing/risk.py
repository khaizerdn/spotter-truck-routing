"""Weather risk rules from the assessment brief.

Pure functions only: no HTTP, no Django. Every threshold lives in this file.

How boundaries are read (the brief's ranges touch at the edges, e.g. rain
"0.10–0.25" and "0.25–0.50"):

* Each range includes its lower number, so rain 0.25 in/hr is High and wind
  35 mph is High.
* Where the brief says "greater than" for No Travel (rain > 1.00, snow > 3.0),
  the boundary value itself stays Severe. Wind says "≥ 55", so 55 is No Travel.
* Wind is measured with gusts (decided with the author: gusts are what push a
  high-sided trailer over). Sustained wind is still reported for context.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum


class Risk(IntEnum):
    LOW = 0
    MODERATE = 1
    HIGH = 2
    SEVERE = 3
    NO_TRAVEL = 4

    @property
    def label(self) -> str:
        return self.name.replace("_", " ").title()


# Lower bounds (inclusive) for Moderate, High and Severe, then the No Travel
# bound and whether that bound is inclusive.
@dataclass(frozen=True)
class Scale:
    moderate: float
    high: float
    severe: float
    no_travel: float
    no_travel_inclusive: bool
    unit: str

    def classify(self, value: float) -> Risk:
        if value > self.no_travel or (self.no_travel_inclusive and value == self.no_travel):
            return Risk.NO_TRAVEL
        if value >= self.severe:
            return Risk.SEVERE
        if value >= self.high:
            return Risk.HIGH
        if value >= self.moderate:
            return Risk.MODERATE
        return Risk.LOW


WIND = Scale(moderate=25, high=35, severe=45, no_travel=55, no_travel_inclusive=True, unit="mph")
RAIN = Scale(moderate=0.10, high=0.25, severe=0.50, no_travel=1.00, no_travel_inclusive=False, unit="in/hr")
SNOW = Scale(moderate=0.5, high=1.0, severe=2.0, no_travel=3.0, no_travel_inclusive=False, unit="in/hr")

# Load rules (pounds).
NO_TRAVEL_WIND_LOAD_LB = 30_000  # 45–54 mph with more than this → No Travel
SEVERE_WIND_LOAD_LB = 40_000  # 35–44 mph with more than this → Severe


@dataclass(frozen=True)
class Weather:
    """One hour of weather at one place, in the units the rules use."""

    wind_mph: float  # sustained, for display only
    gust_mph: float  # used for the wind rule
    rain_in_hr: float  # rain + showers
    snow_in_hr: float


@dataclass(frozen=True)
class Assessment:
    level: Risk
    factor: str  # "wind", "rain", "snow" or "" when everything is Low
    load_rule: bool  # True when the load weight raised the level


def wind_level(gust_mph: float, load_lb: float) -> tuple[Risk, bool]:
    """Wind level after the load rules. Load rules only ever raise the level."""
    base = WIND.classify(gust_mph)
    if base == Risk.SEVERE and load_lb > NO_TRAVEL_WIND_LOAD_LB:
        return Risk.NO_TRAVEL, True
    if base == Risk.HIGH and load_lb > SEVERE_WIND_LOAD_LB:
        return Risk.SEVERE, True
    return base, False


def assess(weather: Weather, load_lb: float) -> Assessment:
    """Overall level = the worst of wind (with load rules), rain and snow.

    On a tie the factor is reported in the order wind, snow, rain.
    """
    wind, load_rule = wind_level(weather.gust_mph, load_lb)
    candidates = [
        (wind, "wind"),
        (SNOW.classify(weather.snow_in_hr), "snow"),
        (RAIN.classify(weather.rain_in_hr), "rain"),
    ]
    level, factor = max(candidates, key=lambda c: c[0])  # max keeps the first on ties
    if level == Risk.LOW:
        return Assessment(Risk.LOW, "", False)
    return Assessment(level, factor, load_rule and factor == "wind")


def rules_summary() -> dict:
    """Thresholds for the frontend legend and heatmap colour scales."""

    def scale(s: Scale) -> dict:
        return {
            "unit": s.unit,
            "bounds": [s.moderate, s.high, s.severe, s.no_travel],
            "no_travel_inclusive": s.no_travel_inclusive,
        }

    return {
        "levels": [r.label for r in Risk],
        "wind": scale(WIND),
        "rain": scale(RAIN),
        "snow": scale(SNOW),
    }
