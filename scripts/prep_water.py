"""
Builds the oceans and lakes, as triangles to fill in.

    python -P -u scripts/prep_water.py [globe | tiles]

Run prep_borders.py first. Downloads into Data/downloads/ and writes to public/data/:
  water.bin         the whole globe, for views far out, a 5 degree cell at a time: Uint32 cells;
                    Int32 west, south, vertices, triangles per cell; then for each cell Uint16 x, y
                    per vertex across it (0-65535) and Uint16 x 3 per triangle
  water-tiles.bin   near the US, for views close in, a 1 degree tile at a time: Uint16 x, y per
                    vertex across the tile (0-65534), then Uint16 x 3 per triangle
  water-tiles.json  {"column,row": [where it starts in Uint16s, vertices, triangles]}; a tile's west
                    is column - 180, its south is row

The whole globe's are the Ocean and Lakes of Data/World-Base-Map-Shapefiles/. Their shores are much
rougher than its states', so by the US the sea is whatever no state or foreign province covers, and
agrees with the basemap's outlines, which come from the same states. Close in, the same oceans and lakes take TIGER's
shores within the US, as the detailed state lines do. Dry and intermittent lakes are left out.
"""

import gzip
import json
import logging
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT / "scripts"))
from prep_basemap import read, us_states  # noqa: E402
from prep_borders import COUNTIES, DOWNLOADS, OUT, STATES, records, states as census_states, waters_of  # noqa: E402

logging.getLogger("shapefile").setLevel(logging.ERROR)  # it warns of every shape with odd rings

CELL = 5  # degrees; the cells the globe is cut into, so its triangles are small enough to bend with it
COARSE = 0.001  # degrees the globe's shores in the US are simplified to (about 100 m), as the basemap's are
NEARBY = 0.01  # and those this many degrees or less around it
ROUGH = 0.05  # and everyone else's
OVERLAP = 0.03  # degrees; how far the two run into each other, as their edges are simplified apart
NEAR_US = 0.1  # degrees from the states that the sea is worked out from them, not from the Ocean
NEAR = 12  # degrees; cells within this of the US are nearby
SMALLEST = 0.03  # degrees across; smaller lakes and islands outside the US are left off the globe
SMALLEST_US = 0.01  # and in it
SMALLEST_TILE = 0.0015  # and in the tiles, about the size the detailed state lines leave out
MOST = 30_000  # vertices a tile can have before its shores are simplified more, as in the Louisiana marshes
FINE = 5e-5  # and the tiles' (about 5 m)
AROUND = 4  # degrees around the US that get tiles
REACH = (-132, -60, 18, 56)  # west, east, south, north; the map can be panned all over this, so it gets them too
SAME = 0.2  # share of a TIGER river or lake that must be water on the basemap too, to be drawn
EDGE = 0.05  # degrees; tiles' straight edges are split this fine, so neighbours meet on the globe


def say(text):
    print(f"[water] {text}", flush=True)


def polygons(geometries):
    """The polygons in some geometries, made valid."""
    parts = np.atleast_1d(np.array(geometries, dtype=object))
    while np.any(shapely.get_type_id(parts) > 3):  # collections, which can hold more of them
        parts = shapely.get_parts(parts)
    parts = parts[shapely.get_type_id(parts) == 3]
    return parts[shapely.area(parts) > 0]


def valid(records_):
    return polygons([shapely.make_valid(shape(r.shape.__geo_interface__)) for r in records_])


def cut(parts, tree, box):
    """What's in a box of the polygons, merged."""
    inside = parts[tree.query(shapely.box(*box), predicate="intersects")]
    if not len(inside):
        return None
    clipped = polygons(shapely.make_valid(shapely.clip_by_rect(inside, *box)))
    return shapely.union_all(clipped) if len(clipped) else None


def triangles(area, edge):
    """An area as vertices [n, 2] and triangles [m, 3] of them."""
    area = polygons(shapely.segmentize(polygons(shapely.make_valid(area)), edge))
    if not len(area):
        return np.empty((0, 2)), np.empty((0, 3), int)
    found = shapely.get_parts(shapely.constrained_delaunay_triangles(area))
    corners = shapely.get_coordinates(found).reshape(-1, 4, 2)[:, :3].reshape(-1, 2)
    places, index = np.unique(corners, axis=0, return_inverse=True)
    return places, index.reshape(-1, 3)


def progress(name, done, total, began):
    if done % max(1, total // 20) == 0 or done == total:
        left = (time.time() - began) / done * (total - done)
        say(f"    {name} {done}/{total}, about {left:.0f} s left")


def without_small(area, smallest):
    """An area without the small lakes and islands in it."""
    parts = polygons(area)
    parts = parts[shapely.area(parts) > smallest**2]
    return shapely.union_all([
        shapely.Polygon(p.exterior, [hole for hole in p.interiors if shapely.Polygon(hole).area > smallest**2]) for p in parts
    ])


def globe(world, tree, us, land, inland):
    say("2/5 the globe")
    us_tree, land_tree, inland_tree = shapely.STRtree(us), shapely.STRtree(land), shapely.STRtree(inland)
    by_us = shapely.simplify(us, 0.02)
    around = shapely.union_all(shapely.buffer(by_us, NEAR_US))
    inner = shapely.union_all(shapely.buffer(by_us, NEAR_US - OVERLAP))
    cells = [(x, y) for x in range(-180, 180, CELL) for y in range(-90, 90, CELL)]
    heads, body, began = [], [], time.time()
    for n, (x, y) in enumerate(cells, 1):
        progress("cells", n, len(cells), began)
        box = shapely.box(x, y, x + CELL, y + CELL)
        edges = (x, y, x + CELL, y + CELL)
        ours = shapely.intersection(around, box)
        area = cut(world, tree, edges)
        if area is None:
            if shapely.is_empty(ours):
                continue
            area = shapely.Polygon()
        sea = ours
        if not shapely.is_empty(ours):
            dry, wet = cut(land, land_tree, edges), cut(inland, inland_tree, edges)
            if dry is not None:
                sea = shapely.difference(ours, dry)
            if wet is not None:
                sea = shapely.union(sea, shapely.intersection(wet, ours))
        is_near = len(us_tree.query(box, predicate="dwithin", distance=NEAR)) > 0
        others = shapely.simplify(without_small(shapely.make_valid(shapely.difference(area, inner)), SMALLEST), NEARBY if is_near else ROUGH)
        here = shapely.simplify(without_small(sea, SMALLEST_US), COARSE)
        area = shapely.union_all(polygons([shapely.make_valid(others), shapely.make_valid(here)]))
        xy, tri = quantized(*triangles(shapely.intersection(area, box), 1), x, y, 65535 / CELL)
        if len(tri):
            heads.append([x, y, len(xy), len(tri)])
            body += [xy.ravel(), tri.ravel()]
    heads, body = np.array(heads, "<i4"), np.concatenate(body)
    with (OUT / "water.bin").open("wb") as file:
        np.array([len(heads)], "<u4").tofile(file)
        heads.tofile(file)
        body.tofile(file)
    raw = (OUT / "water.bin").read_bytes()
    say(f"    {heads[:, 2].sum():,} vertices, {heads[:, 3].sum():,} triangles, "
        f"{len(raw) / 1e6:.2f} MB ({len(gzip.compress(raw)) / 1e6:.2f} MB gzipped)")


def quantized(xy, tri, west, south, scale):
    """Triangles with their vertices as Uint16s."""
    xy = np.round((xy - [west, south]) * scale).clip(0, 65535).astype(np.int64)
    # Rounded, some vertices meet, and their triangles close up.
    xy, same = np.unique(xy, axis=0, return_inverse=True)
    tri = same.reshape(-1)[tri]
    tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 2] != tri[:, 0])]
    if len(xy) > 65536:
        raise ValueError(f"the tile at {west}, {south} has {len(xy):,} vertices, too many for Uint16 indexes")
    return xy.astype("<u2"), tri.astype("<u2")


def main(parts):
    say("1/5 oceans and lakes")
    land, lakes_cut = us_states()
    land_tree = shapely.STRtree(land)
    ocean = valid(read("Ocean"))
    lakes = valid([r for r in read("Lakes") if r.record["featurecla"] != "Intermittent or Dry Lake"])
    # The Great Lakes' US shores are the ones the basemap's outlines follow.
    by_great = shapely.STRtree(lakes).query(lakes_cut, predicate="intersects")
    great = shapely.union_all(np.concatenate([lakes[by_great], polygons(lakes_cut)]))
    great = polygons(shapely.difference(great, shapely.union_all(land[land_tree.query(great, predicate="intersects")])))
    lakes = np.delete(lakes, by_great)
    world = np.concatenate([ocean, great, lakes])
    say(f"    {len(world):,} polygons")

    tree = shapely.STRtree(world)
    if "globe" in parts:
        # Every country's provinces by the US, its own without the Great Lakes.
        foreign = valid([r for r in read("Admin1-Polygons") if not r.record["ADMIN"].startswith("United States of")])
        foreign = foreign[np.unique(shapely.STRtree(foreign).query(land, predicate="dwithin", distance=1)[1])]
        globe(world, tree, land, np.concatenate([land, foreign]), np.concatenate([great, lakes]))
    if "tiles" in parts:
        detail(world, tree, lakes)


def detail(world, tree, lakes):
    say("3/5 county water")
    us = census_states(STATES)
    counties = [r for r in records(COUNTIES) if int(r.record["STATEFP"]) <= 56]
    outline = np.array([shapely.make_valid(shape(r.shape.__geo_interface__)) for r in counties], dtype=object)
    by_lake = set(shapely.STRtree(lakes).query(outline, predicate="intersects")[0].tolist())
    codes = {counties[i].record["GEOID"] for i in by_lake} | {p.stem for p in (DOWNLOADS / "areawater").glob("*.zip")}
    sea, inland, began = [], [], time.time()
    with ThreadPoolExecutor(3) as pool:
        for n, (own_sea, own_inland) in enumerate(pool.map(waters_of, sorted(codes)), 1):
            sea += own_sea
            inland += own_inland
            progress("counties", n, len(codes), began)
    sea = polygons([shapely.make_valid(g) for g in sea])
    inland = polygons([shapely.make_valid(g) for g in inland])

    say(f"4/5 matching {len(inland):,} rivers and lakes")
    # Against water cut into tiles, as the ocean's own polygon is slow to compare with.
    us_parts = polygons(us)
    us_tree = shapely.STRtree(us_parts)
    grid = np.array([(x, y) for x in range(-180, 180) for y in range(15, 75)])
    boxes = shapely.box(grid[:, 0], grid[:, 1], grid[:, 0] + 1, grid[:, 1] + 1)
    in_reach = (grid[:, 0] >= REACH[0]) & (grid[:, 0] < REACH[1]) & (grid[:, 1] >= REACH[2]) & (grid[:, 1] < REACH[3])
    close = np.union1d(us_tree.query(boxes, predicate="dwithin", distance=AROUND)[0], np.flatnonzero(in_reach))
    grid = [tuple(int(v) for v in cell) for cell in grid[close]]
    rough, began = {}, time.time()
    for n, (x, y) in enumerate(grid, 1):
        area = cut(world, tree, (x, y, x + 1, y + 1))
        if area is not None and not shapely.is_empty(area):
            rough[x, y] = area
        progress("tiles", n, len(grid), began)
    waters = polygons(list(rough.values()))
    i, j = shapely.STRtree(waters).query(inland, predicate="intersects")
    shared = np.bincount(i, shapely.area(shapely.intersection(inland[i], waters[j])), len(inland))
    inland = inland[shared >= SAME * shapely.area(inland)]
    fine = np.concatenate([sea, inland])
    fine_tree = shapely.STRtree(fine)
    say(f"    kept {len(inland):,}")

    say("5/5 tiles")
    tiles, out, start, began = {}, [], 0, time.time()
    for n, (x, y) in enumerate(grid, 1):
        progress("tiles", n, len(grid), began)
        box = (x, y, x + 1, y + 1)
        ours = cut(us_parts, us_tree, box)
        area = rough.get((x, y))
        if ours is not None:
            shores = cut(fine, fine_tree, box)
            beyond = shapely.difference(area, ours) if area is not None else None
            kept = [g for g in (shores, beyond) if g is not None]
            area = shapely.union_all(kept, grid_size=1e-7) if kept else None
        if area is None or shapely.is_empty(area):
            continue
        area, fine_to = without_small(area, SMALLEST_TILE), FINE
        while shapely.get_num_coordinates(simple := shapely.simplify(area, fine_to)) > MOST:
            fine_to *= 1.5
        if fine_to > FINE:
            say(f"    {x},{y} is simplified to {fine_to:.6f} degrees")
        xy, tri = quantized(*triangles(simple, EDGE), x, y, 65534)
        if not len(tri):
            continue
        out += [xy.ravel(), tri.ravel()]
        tiles[f"{x + 180},{y}"] = [start, len(xy), len(tri)]
        start += len(xy) * 2 + len(tri) * 3
    np.concatenate(out).tofile(OUT / "water-tiles.bin")
    (OUT / "water-tiles.json").write_text(json.dumps(tiles, separators=(",", ":")))
    sizes = np.array([v * 4 + t * 6 for _, v, t in tiles.values()]) / 1e3
    say(f"done: {len(tiles)} tiles, {start * 2 / 1e6:.1f} MB (a tile: median {np.median(sizes):.0f} KB, "
        f"95th percentile {np.percentile(sizes, 95):.0f} KB, largest {sizes.max():.0f} KB)")


if __name__ == "__main__":
    main(sys.argv[1:] or ["globe", "tiles"])
