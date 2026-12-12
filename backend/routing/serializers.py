"""Input validation for the API (DRF serializers play the role a zod schema
would in a TypeScript backend)."""

import math
from datetime import timedelta, timezone as dt_timezone

from django.utils import timezone
from rest_framework import serializers

from .checkpoints import SPACINGS_MI
from .clients.open_meteo import VARIABLES

# Open-Meteo forecasts reach 16 days; the trip plus the 48 h slider must fit.
MAX_DAYS_AHEAD = 10
MAX_HOURS_PAST = 24
MAX_LOAD_LB = 100_000
# Limits for forecasts posted back by the browser (a long trip at 10 mi spacing
# needs well under 1,000 locations and about 60 hours).
MAX_WEATHER_POINTS = 2000
MAX_WEATHER_HOURS = 17 * 24
WEATHER_VALUE_RANGE = (-1.0, 500.0)  # mph and inches per hour


class PlaceSerializer(serializers.Serializer):
    lat = serializers.FloatField(min_value=-90, max_value=90)
    lon = serializers.FloatField(min_value=-180, max_value=180)
    label = serializers.CharField(required=False, allow_blank=True, max_length=300)


class TripSerializer(serializers.Serializer):
    origin = PlaceSerializer()
    destination = PlaceSerializer()
    departure = serializers.DateTimeField(help_text="ISO 8601 with a time zone, e.g. 2026-12-11T08:00:00Z")
    load_lb = serializers.FloatField(min_value=0, max_value=MAX_LOAD_LB)
    spacing_mi = serializers.ChoiceField(choices=SPACINGS_MI, default=25)
    weather = serializers.JSONField(required=False, allow_null=True, default=None)

    def validate_departure(self, value):
        if timezone.is_naive(value):
            raise serializers.ValidationError("Include a time zone.")
        now = timezone.now()
        if value < now - timedelta(hours=MAX_HOURS_PAST):
            raise serializers.ValidationError("Departure is too far in the past for forecast data.")
        if value > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(f"Departure must be within {MAX_DAYS_AHEAD} days (forecast range).")
        return value

    def validate_weather(self, value):
        """Forecasts the browser fetched from Open-Meteo after a `needs_weather`
        reply. Checked by hand: tens of thousands of numbers would be slow as
        one serializer field each."""
        if value is None:
            return None
        if not isinstance(value, dict):
            raise serializers.ValidationError("Expected an object.")
        stamp = serializers.DateTimeField()
        try:
            start = stamp.to_internal_value(value.get("start")).astimezone(dt_timezone.utc)
            end = stamp.to_internal_value(value.get("end")).astimezone(dt_timezone.utc)
        except serializers.ValidationError:
            raise serializers.ValidationError("start and end must be ISO 8601 times.")
        hours = (end - start) / timedelta(hours=1) + 1
        if hours != int(hours) or not 1 <= hours <= MAX_WEATHER_HOURS:
            raise serializers.ValidationError("start and end must be whole hours, at most 17 days apart.")
        hours = int(hours)

        points, hourly = value.get("points"), value.get("hourly")
        if not isinstance(points, list) or not isinstance(hourly, list) or len(points) != len(hourly):
            raise serializers.ValidationError("points and hourly must be lists of the same length.")
        if len(points) > MAX_WEATHER_POINTS:
            raise serializers.ValidationError(f"At most {MAX_WEATHER_POINTS} locations.")

        clean_points = []
        for p in points:
            if not (isinstance(p, list) and len(p) == 2 and all(_is_number(x) for x in p)):
                raise serializers.ValidationError("Each point must be [lat, lon].")
            if not (-90 <= p[0] <= 90 and -180 <= p[1] <= 180):
                raise serializers.ValidationError("Point out of range.")
            clean_points.append((float(p[0]), float(p[1])))

        lo, hi = WEATHER_VALUE_RANGE
        clean_hourly = []
        for h in hourly:
            if not isinstance(h, dict):
                raise serializers.ValidationError("Each hourly entry must be an object.")
            row = {}
            for name in VARIABLES:
                series = h.get(name)
                if not isinstance(series, list) or len(series) != hours:
                    raise serializers.ValidationError(f"{name} must have {hours} hourly values.")
                for v in series:
                    if v is not None and not (_is_number(v) and lo <= v <= hi):
                        raise serializers.ValidationError(f"{name} has an invalid value.")
                row[name] = series
            clean_hourly.append(row)
        return {"start": start, "end": end, "points": clean_points, "hourly": clean_hourly}


def _is_number(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
