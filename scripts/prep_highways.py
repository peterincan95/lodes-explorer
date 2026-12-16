"""
Builds the highways under the map from Natural Earth's roads.

    python -P -u scripts/prep_highways.py

Reads Road_Ferries-beta2 in Data/World-Base-Map-Shapefiles/, keeping the 50 states' expressways
and other highways (no plain roads, tracks or ferries), and writes public/data/highways.bin:
  Uint32 x 16      how many vertices each scale rank has, 0 to 15
  Float32 x 2 ...  longitude, latitude per vertex (degrees), rank by rank; a latitude of BREAK ends each line
The app draws the ranks in with the city labels' classes (CONFIG.cityLabels).
"""

import sys
from pathlib import Path

import numpy as np
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT / "scripts"))
from prep_basemap import read, vertices  # noqa: E402

OUT = ROOT / "public" / "data" / "highways.bin"

TYPES = {"Expressway", "Other Highway"}
FINE = 0.0005  # degrees the lines are simplified to (about 50 m)
RANKS = 16
EAST, NORTH = -68, 19  # degrees; Puerto Rico and the Virgin Islands are past both


def main():
    print("[highways] 1/2 reading roads", flush=True)
    by_rank = [[] for _ in range(RANKS)]
    for item in read("Road_Ferries-beta2"):
        if item.record["sov_a3"] != "USA" or item.record["type"] not in TYPES:
            continue
        line = shape(item.shape.__geo_interface__)
        west, south, _, _ = line.bounds
        if west > EAST and south < NORTH:
            continue
        by_rank[int(item.record["scalerank"])].append(line)

    print("[highways] 2/2 writing", flush=True)
    out = []
    for lines in by_rank:
        if lines:
            merged = shapely.line_merge(shapely.union_all(np.array(lines, dtype=object)))
            out.append(vertices(shapely.simplify(merged, FINE)))
        else:
            out.append(np.empty((0, 2), "<f4"))
    counts = np.array([len(xy) for xy in out], "<u4")
    with OUT.open("wb") as file:
        counts.tofile(file)
        np.concatenate(out).tofile(file)
    print(f"[highways] done: vertices by rank {counts.tolist()}, {OUT.stat().st_size / 1e6:.2f} MB; "
          f"bounds {np.round(shapely.total_bounds([shapely.union_all(l) for l in by_rank if l]), 1).tolist()}", flush=True)


if __name__ == "__main__":
    main()
