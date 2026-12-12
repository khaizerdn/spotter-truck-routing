from django.conf import settings
from django.core.cache import cache
from django.http import FileResponse, HttpResponseNotFound
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from .clients import ors
from .clients.errors import ProviderError
from .planner import TripRequest, WeatherWindowMismatch, plan_trip
from .serializers import TripSerializer

GEOCODE_CACHE_S = 24 * 60 * 60


@api_view(["GET"])
def health(request):
    return Response({"status": "ok"})


def spa(request):
    """index.html of the built React app (production single-service deploy)."""
    index = settings.FRONTEND_DIST / "index.html"
    if not index.exists():
        return HttpResponseNotFound("Frontend not built. In development, open the Vite server on :5173.")
    return FileResponse(index.open("rb"), content_type="text/html")


@api_view(["GET"])
def geocode(request):
    """Place suggestions for the origin/destination boxes.

    Proxied through Django so the routing API key never reaches the browser.
    """
    q = (request.query_params.get("q") or "").strip()
    if len(q) < 3:
        return Response({"results": []})
    key = f"geocode:{q.lower()[:100]}"
    results = cache.get(key)
    if results is None:
        try:
            places = ors.autocomplete(q)
        except ProviderError as exc:
            return Response({"error": exc.user_message}, status=exc.status)
        results = [{"label": p.label, "lat": p.lat, "lon": p.lon} for p in places]
        cache.set(key, results, GEOCODE_CACHE_S)
    return Response({"results": results})


@api_view(["POST"])
def routes(request):
    """Plan a trip: 3 routes with checkpoints, risk, recommendation and heatmap."""
    s = TripSerializer(data=request.data)
    if not s.is_valid():
        return Response({"error": "Please check the trip details.", "fields": s.errors}, status=status.HTTP_400_BAD_REQUEST)
    d = s.validated_data
    trip = TripRequest(
        origin=(d["origin"]["lat"], d["origin"]["lon"]),
        destination=(d["destination"]["lat"], d["destination"]["lon"]),
        departure=d["departure"],
        load_lb=d["load_lb"],
        spacing_mi=d["spacing_mi"],
        weather=d.get("weather"),
    )
    try:
        # Either the plan, or {"needs_weather": ...}: the forecasts the browser
        # should fetch from Open-Meteo and post back with the same trip.
        return Response(plan_trip(trip))
    except WeatherWindowMismatch:
        return Response(
            {"error": "The forecast hours no longer match this trip. Plan the routes again."},
            status=status.HTTP_409_CONFLICT,
        )
    except ProviderError as exc:
        return Response({"error": exc.user_message}, status=exc.status)
