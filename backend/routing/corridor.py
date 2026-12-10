"""Grid of weather cells covering the corridor around the routes (for the heatmap).

Rows are evenly spaced in Web Mercator, the projection the map uses, so the
browser can paint one pixel per cell into a tiny image and stretch it over the
map's bounds without distortion. Only cells within a buffer of a route are
kept, which keeps the weather request small.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from .geometry import EARTH_RADIUS_MI, LatLon, cumulative_miles, resample

MAX_CELLS = 140  # Open-Meteo counts each location as one call (600/min free)
MIN_BUFFER_MI = 15
MAX_BUFFER_MI = 40


@dataclass(frozen=True)
class Cell:
    row: int
    col: int
    center: LatLon


@dataclass(frozen=True)
class Grid:
    south: float
    west: float
    north: float
    east: float
    rows: int
    cols: int
    cells: list[Cell]


def _merc_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def _merc_lat(y: float) -> float:
    return math.degrees(math.atan(math.sinh(y)))


def build_grid(routes: Sequence[Sequence[LatLon]], max_cells: int = MAX_CELLS) -> Grid:
    total_len = max(cumulative_miles(r)[-1] for r in routes)
    buffer_mi = min(MAX_BUFFER_MI, max(MIN_BUFFER_MI, total_len * 0.05))

    lats = [p[0] for r in routes for p in r]
    lons = [p[1] for r in routes for p in r]
    mid_lat = (min(lats) + max(lats)) / 2
    pad_lat = buffer_mi / 69.0
    pad_lon = buffer_mi / (69.0 * math.cos(math.radians(mid_lat)))
    south, north = min(lats) - pad_lat, max(lats) + pad_lat
    west, east = min(lons) - pad_lon, max(lons) + pad_lon

    # First guess: the corridor covers about (length × 2 buffers) of area.
    area_mi2 = total_len * 2 * buffer_mi * max(1, len(routes) * 0.6)
    cell_mi = max(3.0, math.sqrt(area_mi2 / max_cells))
    for _ in range(4):
        grid = _grid(routes, south, west, north, east, cell_mi, buffer_mi)
        if len(grid.cells) <= max_cells:
            return grid
        cell_mi *= math.sqrt(len(grid.cells) / max_cells) * 1.05
    return grid


def _grid(routes, south, west, north, east, cell_mi, buffer_mi) -> Grid:
    y_top, y_bottom = _merc_y(north), _merc_y(south)
    mid_lat = (south + north) / 2
    # Mercator units per mile at the middle latitude (x and y use the same scale).
    units_per_mi = 1 / (EARTH_RADIUS_MI * math.cos(math.radians(mid_lat)))
    step = cell_mi * units_per_mi
    x_west, x_east = math.radians(west), math.radians(east)
    # An empty margin on every side, wider than the buffer, so the corridor
    # never touches the image edge: the browser's smoothing then fades it out
    # instead of cutting it off in a straight line.
    margin = math.ceil(buffer_mi / cell_mi) + 1
    x_west -= margin * step
    y_top += margin * step
    cols = max(1, math.ceil((x_east - x_west) / step)) + margin
    rows = max(1, math.ceil((y_top - y_bottom) / step)) + margin
    # Re-fit the bounds to a whole number of cells.
    x_east = x_west + cols * step
    y_bottom = y_top - rows * step

    # Mark cells that a route passes through, then grow them by the buffer.
    hit = set()
    for r in routes:
        for lat, lon in resample(r, cumulative_miles(r), cell_mi / 2):
            c = int((math.radians(lon) - x_west) / step)
            rr = int((y_top - _merc_y(lat)) / step)
            hit.add((min(max(rr, 0), rows - 1), min(max(c, 0), cols - 1)))
    k = buffer_mi / cell_mi
    reach = math.ceil(k)
    kernel = [(dr, dc) for dr in range(-reach, reach + 1) for dc in range(-reach, reach + 1) if dr * dr + dc * dc <= k * k]
    keep = {(r + dr, c + dc) for r, c in hit for dr, dc in kernel if 0 <= r + dr < rows and 0 <= c + dc < cols}

    cells = [
        Cell(
            row=r,
            col=c,
            center=(_merc_lat(y_top - (r + 0.5) * step), math.degrees(x_west + (c + 0.5) * step)),
        )
        for r, c in sorted(keep)
    ]
    return Grid(
        south=_merc_lat(y_bottom),
        west=math.degrees(x_west),
        north=_merc_lat(y_top),
        east=math.degrees(x_east),
        rows=rows,
        cols=cols,
        cells=cells,
    )
