from routing.corridor import MAX_CELLS, build_grid

from .fakes import line_route

NORTH = line_route([(39.74, -104.99), (41.1, -105.6), (41.6, -109.2), (40.76, -111.89)]).points
SOUTH = line_route([(39.74, -104.99), (39.07, -108.55), (40.76, -111.89)]).points


def test_grid_stays_within_budget():
    assert 0 < len(build_grid([NORTH, SOUTH]).cells) <= MAX_CELLS


def test_corridor_never_touches_the_image_edge():
    # Edge cells would be cut off in a straight line instead of fading out.
    g = build_grid([NORTH, SOUTH])
    assert all(0 < c.row < g.rows - 1 and 0 < c.col < g.cols - 1 for c in g.cells)


def test_cells_cover_the_routes():
    g = build_grid([NORTH])
    lat, lon = NORTH[len(NORTH) // 2]
    nearest = min(g.cells, key=lambda c: (c.center[0] - lat) ** 2 + (c.center[1] - lon) ** 2)
    assert abs(nearest.center[0] - lat) < 0.5 and abs(nearest.center[1] - lon) < 0.5
    assert g.south < lat < g.north and g.west < lon < g.east
