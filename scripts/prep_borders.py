"""
Builds the detailed state lines that replace the basemap's zoomed in, from Census TIGER/Line.

    python -P -u scripts/prep_borders.py

Downloads what it needs into Data/downloads/. Run prep_basemap.py first. Writes to public/data/:
  border-tiles.bin   Uint16 x, y per vertex, across its 1 degree tile (0-65534); 65535, 65535 ends each line
  border-tiles.json  {"column,row": [first vertex, vertices]}; a tile's west is column - 180, its south is row

TIGER's state polygons run out to the states' legal limits, 3 nautical miles off the ocean
coast. So the state borders are kept only where they match the basemap's outlines or the
Census's shore-clipped ones, and the shore comes from TIGER's water polygons for the counties
by the sea: the edges of its oceans, bays and sounds, and of the big rivers and lakes
whose banks the basemap draws too (the Hudson, Lake Pontchartrain). The Great Lakes' shores
are made the same way, and the legal boundary across their water is dropped.
"""

import json
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
DOWNLOADS = ROOT / "Data" / "downloads"
OUT = ROOT / "public" / "data"
TIGER = "https://www2.census.gov/geo/tiger"
STATES = f"{TIGER}/TIGER2025/STATE/tl_2025_us_state.zip"
COAST = f"{TIGER}/TIGER2025/COASTLINE/tl_2025_us_coastline.zip"
CLIPPED = f"{TIGER}/GENZ2024/shp/cb_2024_us_state_500k.zip"
COUNTIES = f"{TIGER}/GENZ2024/shp/cb_2024_us_county_500k.zip"
WATER = f"{TIGER}/TIGER{{year}}/AREAWATER/tl_{{year}}_{{county}}_areawater.zip"

BREAK = 65535
FINE = 4e-5  # degrees the lines are simplified to (about 4 m)
PIECE = 0.005  # degrees; the pieces borders are kept or dropped by
NEAR_CLIPPED = 0.005  # degrees a border can be from the shore-clipped outlines
NEAR_BASEMAP = 0.02  # and from the basemap's, which are rougher
NEAR_BORDER = 0.004  # degrees; basemap lines further than this from every border are shores
INLAND = 0.8  # degrees; basemap lines further than this from the ocean are no shores
NEAR_SHORE = 0.01  # degrees a river's or lake's bank can be from the basemap's shores
NEAR_LAKE = 0.1  # degrees; the same for basemap lines by the Great Lakes
SEA = {"H2051", "H2053"}  # TIGER's classes for bays and sounds, and the ocean
LAKES = {"Lk Superior", "Lk Michigan", "Lk Huron", "Lk St Clair", "Lk Erie", "Lk Ontario"}  # treated as sea
BIG_LAKE = 0.03  # square degrees; smaller water the clipped outlines leave out isn't a Great Lake
BIG_WATER = 1e6  # square metres; rivers and lakes smaller than this are left out
SMALLEST = 0.006  # degrees; islands with a shorter shore than this are left out
SHORTEST = 0.05  # degrees; shorter leftovers of borders, joined to nothing, are dropped


def say(text):
    print(f"[borders] {text}", flush=True)


def records(url):
    path = DOWNLOADS / url.rsplit("/", 1)[1]
    if not path.exists():
        say(f"downloading {path.name}")
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(url, part)
        part.replace(path)
    return list(shapefile.Reader(str(path), encoding="utf-8", encodingErrors="replace").iterShapeRecords())


def water_file(county):
    """A county's TIGER water polygons, downloaded the first time."""
    path = DOWNLOADS / "areawater" / f"{county}.zip"
    # The server refuses a few of the 2025 files, so those counties come from 2024's.
    for attempt, year in enumerate([2025, 2025, 2024, 2024]):
        if path.exists():
            break
        time.sleep(3 * attempt)
        part = path.with_suffix(".part")
        try:
            urllib.request.urlretrieve(WATER.format(year=year, county=county), part)
        except OSError:
            continue
        if zipfile.is_zipfile(part):
            part.replace(path)
            if year != 2025:
                say(f"    {county} comes from {year}")
    if not path.exists():
        raise OSError(f"no water for county {county}")
    return path


def waters_of(county):
    """A county's sea polygons (the Great Lakes among them), and those of its big rivers and lakes."""
    sea, inland = [], []
    for r in shapefile.Reader(str(water_file(county)), encoding="utf-8", encodingErrors="replace").iterShapeRecords():
        if r.record["MTFCC"] in SEA or (r.record["FULLNAME"] in LAKES and r.record["AWATER"] >= BIG_WATER):
            sea.append(shape(r.shape.__geo_interface__))
        elif r.record["AWATER"] >= BIG_WATER:
            inland.append(shape(r.shape.__geo_interface__))
    return sea, inland


def water(county):
    """A county's water as one shape (its sea, big rivers and lakes), and the sea's own polygons."""
    sea, inland = waters_of(county)
    # Merged, as some lie over others: the Salish Sea covers Puget Sound.
    return shapely.union_all(np.array([shapely.make_valid(g) for g in sea + inland], dtype=object)), sea


def ids(pieces):
    """A number for each segment, the same whichever way it runs, for matching those two files share."""
    x, y = np.round(pieces.sum(axis=1) * 1e6).astype(np.int64).T
    return x * 1_000_000_007 + y


def states(url):
    """The 50 states and DC."""
    shapes = [shapely.make_valid(shape(r.shape.__geo_interface__)) for r in records(url) if int(r.record["STATEFP"]) <= 56]
    return np.array(shapes, dtype=object)


def great_lakes():
    """The US side of the Great Lakes and Lake St. Clair: what the shore-clipped states leave out there."""
    area = shapely.box(-93.5, 41, -74, 49.5)
    lakes = shapely.difference(shapely.intersection(shapely.union_all(states(STATES)), area), shapely.union_all(states(CLIPPED)))
    lakes = shapely.get_parts(lakes)
    return lakes[shapely.area(lakes) >= BIG_LAKE]


def outlines(url):
    """The boundaries of the 50 states and DC."""
    parts = shapely.get_parts(shapely.get_parts(states(url)))
    return shapely.boundary(parts[shapely.get_type_id(parts) == 3])


def segments(lines):
    """Every segment of the lines, as [n, 2, 2] coordinates."""
    xy, line = shapely.get_coordinates(shapely.get_parts(lines), return_index=True)
    joined = line[1:] == line[:-1]
    return np.stack([xy[:-1][joined], xy[1:][joined]], axis=1)


def basemap():
    """The segments of state-outlines.bin."""
    xy = np.fromfile(OUT / "state-outlines.bin", "<f4").reshape(-1, 2).astype(float)
    ok = (xy[:-1, 1] < 900) & (xy[1:, 1] < 900)
    return np.stack([xy[:-1][ok], xy[1:][ok]], axis=1)


def near(points, pieces, distance):
    tree = shapely.STRtree(shapely.linestrings(pieces))
    found = np.zeros(len(points), bool)
    found[tree.query(points, predicate="dwithin", distance=distance)[0]] = True
    return found


def main():
    say("1/4 state borders")
    clipped = shapely.line_merge(shapely.union_all(outlines(CLIPPED)))
    merged = shapely.line_merge(shapely.union_all(outlines(STATES), grid_size=1e-7))
    pieces = segments(shapely.segmentize(merged, PIECE))
    middles = shapely.points(pieces.mean(axis=1))
    keep = near(middles, segments(clipped), NEAR_CLIPPED) | near(middles, basemap(), NEAR_BASEMAP)
    lakes = great_lakes()
    # A lake's far side is the border with Canada itself, so it needs a little margin.
    keep[shapely.STRtree(shapely.buffer(lakes, 1e-4)).query(middles, predicate="intersects")[0]] = False
    borders = shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.linestrings(pieces[keep]))))
    borders = borders[shapely.length(borders) >= SHORTEST]
    say(f"    kept {keep.mean():.0%} of {len(keep):,} pieces, as {len(borders)} lines")

    say("2/4 shores")
    base = basemap()
    coast = records(COAST)
    is_lake = np.array([r.record["NAME"] == "Great Lakes" for r in coast])
    coast = np.array([shape(r.shape.__geo_interface__) for r in coast], dtype=object)
    middles = shapely.points(base.mean(axis=1))
    by_water = np.zeros(len(base), bool)
    by_water[shapely.STRtree(coast[~is_lake]).query(middles, predicate="dwithin", distance=INLAND)[0]] = True
    by_water[shapely.STRtree(np.concatenate([coast[is_lake], lakes])).query(middles, predicate="dwithin", distance=NEAR_LAKE)[0]] = True
    shores = base[by_water & ~near(middles, segments(borders), NEAR_BORDER)]
    counties = [r for r in records(COUNTIES) if int(r.record["STATEFP"]) <= 56]
    outline = np.array([shapely.make_valid(shape(r.shape.__geo_interface__)) for r in counties], dtype=object)
    by_sea = np.zeros(len(counties), bool)
    by_sea[shapely.STRtree(np.concatenate([coast, shapely.linestrings(shores)])).query(outline, predicate="dwithin", distance=0.02)[0]] = True
    codes = sorted(r.record["GEOID"] for r, yes in zip(counties, by_sea) if yes)
    (DOWNLOADS / "areawater").mkdir(exist_ok=True)
    waters, sea, began = [], [], time.time()
    with ThreadPoolExecutor(3) as pool:
        for n, (merged_water, own_sea) in enumerate(pool.map(water, codes), 1):
            waters.append(merged_water)
            sea += own_sea
            if n % 20 == 0 or n == len(codes):
                left = (time.time() - began) / n * (len(codes) - n)
                say(f"    water of {n}/{len(codes)} counties, about {left:.0f} s left")
    # Counties share their edges exactly, so the edges that only one has are the shores.
    parts = shapely.get_parts(shapely.get_parts(np.array(waters, dtype=object)))
    edges = segments(shapely.boundary(parts[shapely.get_type_id(parts) == 3]))
    edge_ids = ids(edges)
    _, first, times = np.unique(edge_ids, return_index=True, return_counts=True)
    edges, edge_ids = edges[first[times == 1]], edge_ids[first[times == 1]]
    # The sea also ends at the states' legal limits, which are no shore.
    is_limit = np.isin(edge_ids, ids(segments(outlines(STATES))))
    is_sea = np.isin(edge_ids, ids(segments(shapely.boundary(np.array(sea, dtype=object)))))
    is_bank = near(shapely.points(edges.mean(axis=1)), shores, NEAR_SHORE)
    say(f"    {len(edges):,} edges: {is_limit.mean():.0%} legal limits, {(is_sea & ~is_limit).mean():.0%} by the sea")
    edges = edges[~is_limit & (is_sea | is_bank)]
    shore = shapely.get_parts(shapely.line_merge(shapely.multilinestrings(shapely.linestrings(edges))))
    shore = shore[shapely.length(shore) >= SMALLEST]
    say(f"    {len(shore):,} shorelines")

    say("3/4 cutting into tiles")
    lines = shapely.segmentize(shapely.simplify(np.concatenate([borders, shore]), FINE), 0.1)
    tree = shapely.STRtree(lines)
    west, south, east, north = np.floor(shapely.total_bounds(lines)).astype(int)
    tiles, vertices, start = {}, [], 0
    for x in range(west, east + 1):
        for y in range(south, north + 1):
            inside = lines[tree.query(shapely.box(x, y, x + 1, y + 1))]
            cut = shapely.get_parts(shapely.get_parts(shapely.clip_by_rect(inside, x, y, x + 1, y + 1)))
            cut = cut[shapely.get_type_id(cut) == 1]
            if not len(cut):
                continue
            first = start
            for line in cut:
                xy = np.round((shapely.get_coordinates(line) - [x, y]) * 65534).clip(0, 65534).astype("<u2")
                xy = xy[np.r_[True, np.any(xy[1:] != xy[:-1], axis=1)]]
                if len(xy) < 2:
                    continue
                vertices += [xy, np.array([[BREAK, BREAK]], "<u2")]
                start += len(xy) + 1
            if start > first:
                tiles[f"{x + 180},{y}"] = [first, start - first]

    say("4/4 writing")
    np.concatenate(vertices).tofile(OUT / "border-tiles.bin")
    (OUT / "border-tiles.json").write_text(json.dumps(tiles, separators=(",", ":")))
    sizes = np.array([n for _, n in tiles.values()]) * 4 / 1e3
    say(f"done: {start:,} vertices in {len(tiles)} tiles, {start * 4 / 1e6:.2f} MB "
        f"(a tile: median {np.median(sizes):.0f} KB, largest {sizes.max():.0f} KB)")


if __name__ == "__main__":
    main()
