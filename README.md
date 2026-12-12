# Weather-Aware Truck Routing

A React + Django web app that helps a truck driver choose the safest of three
routes, using the forecast weather where the truck will be **when it gets there**,
the load weight, and travel time.

- **Live app:** https://spotter-truck-routing-0k7y.onrender.com (free Render instance: the first visit after it has been idle takes about 50 seconds to wake up)
- **Walkthrough (Loom):** https://www.loom.com/share/87275ee9ce414ce38249db1ce214b840

## What it does

1. Enter an origin and destination (place search), a departure time, the load
   weight and a checkpoint spacing (10 / 25 / 50 mi).
2. The API finds three distinct truck routes, places a checkpoint every N miles
   on each, works out when the truck reaches each one, and looks up the hourly
   forecast for that place and hour.
3. Each checkpoint gets a risk level (Low → No Travel) from wind, rain, snow
   and the load rules. The routes are ranked and the best one is recommended
   with a one-line reason.
4. The map shows all routes and checkpoints (click one for its ETA, weather and
   the rule that set its level), with the selected route coloured by risk. A
   heatmap covers the corridor and a slider (or ▶) moves it through the next
   0–48 hours in risk, wind gust, rain or snow mode.

## How it works

```
POST /api/routes/
  │
  ├─ alternatives.find_routes ── OpenRouteService (driving-hgv, weight-restricted)
  │     short trips: ORS's own alternatives
  │     longer trips: direct route + 6 detours via sideways-pushed midpoints,
  │                   keeping distinct, non-looping, not-too-slow ones
  ├─ checkpoints.build_timeline ── time at every vertex from ORS step durations
  ├─ checkpoints.place_checkpoints ── every N mi + destination, ETA, miles owned
  ├─ corridor.build_grid ── heatmap cells within a buffer of the routes
  ├─ clients.open_meteo.fetch ── one hourly series per location, batched, cached
  ├─ risk.assess ── level per checkpoint (and per heatmap cell × hour)
  └─ recommend.recommend ── ranking + reason
```

Everything below `planner.py` that makes a decision (`risk`, `checkpoints`,
`recommend`, `corridor`, `geometry`) is a pure function with unit tests; only
`planner.py` and `clients/` touch the network.

### Interpreting the rules

The brief's thresholds, with the edges made explicit:

| | Low | Moderate | High | Severe | No Travel |
|---|---|---|---|---|---|
| Wind (gusts, mph) | < 25 | 25 – < 35 | 35 – < 45 | 45 – < 55 | ≥ 55 |
| Rain (in/hr) | < 0.10 | 0.10 – < 0.25 | 0.25 – < 0.50 | 0.50 – 1.00 | > 1.00 |
| Snow (in/hr) | < 0.5 | 0.5 – < 1.0 | 1.0 – < 2.0 | 2.0 – 3.0 | > 3.0 |

- **Ranges touch** (rain "0.10–0.25" and "0.25–0.50"), so each range includes its
  lower number: rain 0.25 is High. Where No Travel is written as "greater than"
  (rain > 1.00, snow > 3.0) the boundary value stays Severe.
- **Wind uses gusts.** Gusts, not the average, are what push a high-sided
  trailer over. Sustained wind is still shown in each checkpoint's details.
- **Rain** is Open-Meteo `rain + showers`, **snow** is `snowfall` (inches of snow
  per hour, not water equivalent).
- **Load rules only ever raise a level:** ≥ 55 mph → No Travel; 45–54 mph with
  > 30,000 lb → No Travel; 35–44 mph with > 40,000 lb → Severe.
- **A checkpoint's level** is the worst of wind, rain and snow.
- **Forecast hour:** departure + ETA, rounded to the nearest hour.

### Miles and ranking

- **Risk miles:** each checkpoint stands for the stretch halfway to its
  neighbours, so the miles per level always add up to the route length.
- **Ranking** (best first):
  1. Fewest **No Travel** miles. The brief doesn't mention No Travel, so it is
     checked first: a route that crosses a No Travel stretch never beats one
     that doesn't.
  2. Fewest **Severe** miles.
  3. Fewest **High** miles.
  4. Lowest **average risk** (distance-weighted, Low = 0 … No Travel = 4), but
     only when the difference is at least 0.1. Without that margin, a much
     longer route crossing the same bad weather "wins" because its extra calm
     miles dilute the average (a real case: 0.14 vs 0.15 on Denver → Salt Lake
     City, for a route 1 h slower).
  5. Shortest **travel time**.

  Miles are compared to 0.1 mi.
- If **every** route has No Travel miles, the best one is still shown, with a
  warning to use the slider to look for a safer departure.

### Routes

OpenRouteService computes alternative routes only for trips under 100 km. For
longer trips the API asks for the direct route plus six detours forced through
a via point pushed sideways (±18 %, ±25 %, ±35 % of the trip length) from the
midpoint. It then keeps detours that:

- share no more than 80 % of their road with a route already kept,
- take no more than 1.6× the fastest route's time, and
- preferably do not **backtrack**. A via point that lands off the natural road
  makes the route loop back on itself; these loops are measured and only used
  when nothing cleaner is left.

Routing uses the `driving-hgv` (truck) profile with a weight restriction of
load + 35,000 lb (an assumed tractor-and-trailer weight), so roads with lower
weight limits are avoided.

### Heatmap

The server returns a grid over the corridor (cells within a 15–40 mi buffer of
any route, at most 140 cells), each cell carrying 49 hourly values. Rows are
evenly spaced in Web Mercator, so the browser paints the grid as one tiny
image (one pixel per cell), enlarges it with high-quality smoothing, and lays
it over the map as a single overlay that Leaflet moves and zooms with the
map.

In the browser the coarse grid is interpolated into a smooth field
(`frontend/src/heatfield.ts`). Values use Catmull-Rom, which passes exactly
through each cell's value, so a lone No Travel cell still shows as No Travel
rather than being blurred down to Moderate. The corridor edge fades out using a
separately smoothed coverage mask.

The slider never calls the server. Each hour's field is built once and cached,
and a slider tick blends two cached frames. During playback the frames blend between neighbouring forecast hours,
so it moves smoothly. Calm areas are nearly transparent, and colour builds as
values approach each threshold, crossing into each level's colour exactly at
the brief's numbers.

### Third-party APIs and limits

| Service | Used for | Free-tier notes |
|---|---|---|
| [OpenRouteService](https://openrouteservice.org) (HeiGIT) | truck routes, place search | 2,000 routes/day, 40/min. A long trip uses 7 route calls. The API moved to `api.heigit.org` in 2026. |
| [Open-Meteo](https://open-meteo.com) | hourly forecast, no key | Each location counts as one call: 600/min, 10,000/day. A search uses about 150–300 locations. |
| Esri World Imagery + Transportation / Places reference | dark satellite basemap with roads and names | no key |

Results are cached in memory: routes for 1 h, weather for 30 min, place
search for 24 h. Changing the spacing re-uses the cached routes, and most of
the weather comes from the cache too.

**Weather from the browser when the server is refused.** Open-Meteo's free
tier limits requests per IP address, and hosting platforms (Render included)
share outgoing addresses between many apps, so the server can be refused even
when this app has made only a few calls. When that happens, `/api/routes/`
answers `{"needs_weather": {points, start, end, query}}` instead of failing.
The browser fetches exactly those points from Open-Meteo from the visitor's
own address (Open-Meteo allows cross-origin requests), then posts the same trip
again with the raw forecasts. The server validates them (shape, size, value
ranges, and that they cover the trip's hours) and runs the same risk rules and
ranking. Forecasts sent by a browser are used for that request only and never
stored in the shared cache, so one visitor cannot change another's results.
The browser keeps what it fetched in memory, so a spacing change only fetches
new points. `WEATHER_SOURCE=browser` skips the server attempt entirely.

### Assumptions and limits

- The truck drives continuously from departure (no rest breaks or fuel stops).
- Forecasts come from Open-Meteo's best model for each place. Departures from
  24 h ago to 10 days ahead are accepted. Accuracy drops after a few days.
- Wider spacing can step over a short bad stretch that 10-mi spacing catches.
  That trade-off is why the spacing is the user's choice.
- Where a detour cannot be found (for example on islands or narrow
  corridors), fewer than three routes are shown, with a note.

## Run locally

Requirements: Python 3.12 with [uv](https://docs.astral.sh/uv/), Node 22, and a
free OpenRouteService key from <https://account.heigit.org/signup>.

```sh
# API on :8010
cd backend
cp .env.example .env          # set ORS_API_KEY (and DJANGO_SECRET_KEY)
uv sync
uv run python manage.py runserver 8010

# Web app on :5173 (proxies /api to :8010)
cd frontend
npm install
npm run dev
```

Checks:

```sh
cd backend && uv run pytest              # risk, checkpoints, ranking, routes, API
cd frontend && npm run build && npm run lint
```

## Deploy

The `Dockerfile` builds the React app and serves it from Django: WhiteNoise
serves the files and Gunicorn runs Django. It runs one container on any
Docker host.

Set these environment variables:
- `ORS_API_KEY`
- `DJANGO_SECRET_KEY`
- `DJANGO_ALLOWED_HOSTS` (the app's host name)
- optionally `CSRF_TRUSTED_ORIGINS`
- optionally `WEATHER_SOURCE`: `auto` (default) or `browser` (see "Weather from the browser" above)

```sh
docker build -t truck-routing .
docker run -p 8000:8000 --env-file backend/.env -e DJANGO_DEBUG=false truck-routing
```

## Project layout

```
backend/
  config/            Django settings and URLs
  routing/
    risk.py          thresholds, load rules, assess()
    checkpoints.py   travel-time timeline, checkpoint placement
    recommend.py     ranking and reason
    alternatives.py  three distinct routes
    corridor.py      heatmap grid
    geometry.py      distances, interpolation, simplification
    planner.py       orchestration and response shape
    clients/         OpenRouteService and Open-Meteo
    serializers.py   input validation
    views.py         /api/health, /api/geocode, /api/routes
    tests/
frontend/src/
  App.tsx            layout and state
  components/        TripForm, PlaceAutocomplete, RouteCard, MapView,
                     RoutesLayer, HeatmapLayer, ForecastBar
  risk.ts            colours and the continuous colour scale
  api.ts, types.ts, format.ts, form.ts
```

Built with help from Claude Code.
