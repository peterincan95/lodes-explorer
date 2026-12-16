"""
Builds the globe's basemap: the US states' outlines.

    python -P -u scripts/prep_basemap.py

Reads the shapefiles in Data/World-Base-Map-Shapefiles/ and writes
public/data/state-outlines.bin: Float32 longitude, latitude per vertex (degrees). A vertex with
latitude BREAK ends each line.

The outlines come from the state polygons, so they include the coast. A border two states share
is in both polygons, so the outlines are merged to draw it once; twice would look brighter.

In the Great Lakes the polygons follow the legal boundary across the water, so the lakes are cut
out of them first, with Census outlines (downloaded into Data/downloads/). The rivers between
the lakes keep the boundary.
"""

import sys
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT / "scripts"))
from prep_borders import CLIPPED, great_lakes, states as census_states  # noqa: E402

SOURCE = ROOT / "Data" / "World-Base-Map-Shapefiles" / "World-Base-Map-Shapefiles"
OUT = ROOT / "public" / "data" / "state-outlines.bin"

BREAK = 999.0
FINE = 0.001  # degrees the lines are simplified to (about 100 m)
BEYOND = 0.03  # degrees the lakes are cut past the Census's boundary, as these polygons' is rougher
SMALLEST = 0.02  # degrees; scraps and islands left by the cut with a shorter outline are dropped
LONGEST = 0.1  # degrees; longer segments are split, as a border along a parallel curves on the globe


def read(name):
    reader = shapefile.Reader(str(SOURCE / f"{name}.shp"), encoding="utf-8", encodingErrors="replace")
    return list(reader.iterShapeRecords())


def vertices(lines):
    """Every line's longitude, latitude pairs, each line followed by a break."""
    parts = shapely.get_parts(lines)
    parts = parts[shapely.get_type_id(parts) == 1]
    out = []
    for line in parts:
        out.append(shapely.get_coordinates(line))
        out.append([[0.0, BREAK]])
    return np.concatenate(out).astype("<f4")


def us_states():
    """The states' polygons without the Great Lakes, and the lakes."""
    states = [shapely.make_valid(shape(r.shape.__geo_interface__)) for r in read("Admin1-Polygons")
              if r.record["ADMIN"].startswith("United States of")]
    # The lakes, and a margin past the border with Canada, but none of the land.
    lakes = shapely.union_all(great_lakes())
    cut = shapely.difference(shapely.buffer(lakes, BEYOND), shapely.union_all(census_states(CLIPPED)))
    states = [shapely.difference(s, cut) if shapely.intersects(s, lakes) else s for s in states]
    # make_valid can leave stray lines beside a state's polygons, and a mix has no boundary.
    parts = shapely.get_parts(shapely.get_parts(np.array(states, dtype=object)))
    return parts[shapely.get_type_id(parts) == 3], lakes


def main():
    print("[basemap] 1/2 state outlines", flush=True)
    parts, lakes = us_states()
    scraps = shapely.dwithin(parts, lakes, BEYOND) & (shapely.length(parts) < SMALLEST)
    outlines = shapely.boundary(parts[~scraps])
    lines = shapely.get_parts(shapely.line_merge(shapely.union_all(outlines, grid_size=1e-6)))
    state_xy = vertices(shapely.segmentize(shapely.simplify(lines, FINE), LONGEST))

    print("[basemap] 2/2 writing", flush=True)
    state_xy.tofile(OUT)
    print(f"[basemap] done: {len(state_xy):,} vertices ({len(lines)} lines), {OUT.stat().st_size / 1e6:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
