"""Input validation for the API (DRF serializers play the role a zod schema
would in a TypeScript backend)."""

from datetime import timedelta

from django.utils import timezone
from rest_framework import serializers

from .checkpoints import SPACINGS_MI

# Open-Meteo forecasts reach 16 days; the trip plus the 48 h slider must fit.
MAX_DAYS_AHEAD = 10
MAX_HOURS_PAST = 24
MAX_LOAD_LB = 100_000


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

    def validate_departure(self, value):
        if timezone.is_naive(value):
            raise serializers.ValidationError("Include a time zone.")
        now = timezone.now()
        if value < now - timedelta(hours=MAX_HOURS_PAST):
            raise serializers.ValidationError("Departure is too far in the past for forecast data.")
        if value > now + timedelta(days=MAX_DAYS_AHEAD):
            raise serializers.ValidationError(f"Departure must be within {MAX_DAYS_AHEAD} days (forecast range).")
        return value
