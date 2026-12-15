"""
Builds the globe's basemap: the world's coastlines and the US state lines.

    python -P -u scripts/prep_basemap.py

Reads the shapefiles in Data/World-Base-Map-Shapefiles/ and writes public/data/basemap.bin:
Uint32 coast vertex count, Uint32 state vertex count, then Float32 longitude, latitude per
vertex (degrees), the coast first. A vertex with latitude BREAK ends each line.

The state lines are the state boundaries plus the borders with Canada and Mexico, which the
layer of state boundaries leaves out. Neither layer says which country a line is in, so lines
are kept by where they run. The coast is detailed around the states and coarse elsewhere, as
the map can't zoom in there.
"""

from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "Data" / "World-Base-Map-Shapefiles" / "World-Base-Map-Shapefiles"
OUT = ROOT / "public" / "data" / "basemap.bin"

BREAK = 999.0
# The lower 48, Hawaii, and Alaska, whose westernmost islands are past 180 degrees.
NEAR = shapely.union_all([box(-126, 23, -65, 50.5), box(-161, 18.5, -154, 22.7),
                          box(-180, 51, -141, 72), box(-141, 54.4, -129.5, 60.5), box(172, 51, 180, 54)])
FINE = 0.001  # degrees the lines are simplified to around the states (about 100 m)
COARSE = 0.05  # and elsewhere
LONGEST = 0.1  # degrees; longer segments are split, as a border along a parallel curves on the globe


def read(name):
    reader = shapefile.Reader(str(SOURCE / f"{name}.shp"), encoding="utf-8", encodingErrors="replace")
    return list(reader.iterShapeRecords())


def geometries(records):
    return np.array([shape(r.shape.__geo_interface__) for r in records], dtype=object)


def vertices(lines):
    """Every line's longitude, latitude pairs, each line followed by a break."""
    parts = shapely.get_parts(lines)
    parts = parts[shapely.get_type_id(parts) == 1]
    out = []
    for line in parts:
        out.append(shapely.get_coordinates(line))
        out.append([[0.0, BREAK]])
    return np.concatenate(out).astype("<f4")


def main():
    print("[basemap] 1/3 coast", flush=True)
    coast = geometries(read("Coast"))
    near = shapely.segmentize(shapely.simplify(shapely.intersection(coast, NEAR), FINE), LONGEST)
    far = shapely.simplify(shapely.difference(coast, NEAR), COARSE)
    both = shapely.get_parts(np.concatenate([near, far]))
    coast_xy = vertices(both[~shapely.is_empty(both)])

    print("[basemap] 2/3 state lines", flush=True)
    states = [shapely.make_valid(shape(r.shape.__geo_interface__)) for r in read("Admin1-Polygons")
              if r.record["ADMIN"].startswith("United States of")]
    inside = shapely.buffer(shapely.simplify(shapely.unary_union(states), 0.01), 0.02)
    shapely.prepare(inside)
    lines = np.concatenate([geometries(read("Admin1-Lines")), geometries(read("Admin0-Lines"))])
    lines = lines[shapely.intersects(inside, lines)]
    # Lines of neighbouring countries only touch the edge; the Delaware Bay line is partly at sea.
    share = shapely.length(shapely.intersection(lines, inside)) / np.maximum(shapely.length(lines), 1e-9)
    lines = lines[share > 0.2]
    state_xy = vertices(shapely.segmentize(shapely.simplify(lines, FINE), LONGEST))

    print("[basemap] 3/3 writing", flush=True)
    with open(OUT, "wb") as f:
        np.array([len(coast_xy), len(state_xy)], dtype="<u4").tofile(f)
        coast_xy.tofile(f)
        state_xy.tofile(f)
    print(f"[basemap] done: {len(coast_xy):,} coast and {len(state_xy):,} state line vertices "
          f"({len(lines)} lines), {OUT.stat().st_size / 1e6:.2f} MB", flush=True)


if __name__ == "__main__":
    main()
