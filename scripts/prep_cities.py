"""
Builds the city labels' file from Natural Earth's populated places.

    python -P -u scripts/prep_cities.py

Reads Populated-Places-Beta2 and the state polygons in Data/World-Base-Map-Shapefiles/ and
writes public/data/cities.json: for each state, [name, longitude, latitude, scale rank] per
place, in the order they should claim space: by scale rank, then population. The app groups
the ranks into label classes (CONFIG.cityLabels).

The source has no country or state, so places are matched to the state polygons. Rank 0 is New
York's real rank, but it also stands for "no rank" on several hundred small places: those with a
population go last, at UNRANKED, and the rest (mostly second copies of ranked places) are left out.
"""

import json
from pathlib import Path

import numpy as np
import shapefile  # pyshp
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "Data" / "World-Base-Map-Shapefiles" / "World-Base-Map-Shapefiles"
OUT = ROOT / "public" / "data" / "cities.json"

UNRANKED = 13  # one past the lowest rank in the source
OFFSHORE = 0.03  # degrees; places this close to a state but in no other country are on its simplified coast
SAME_PLACE = 0.2  # degrees; two places of one name in a state this close are one place

NAMES = {"Washington,  D.C.": "Washington, D.C.", "Ft.  Worth": "Fort Worth", "Mckinney": "McKinney",
         "Islamorada, Village of Islands": "Islamorada", "Hartsville/Trousdale County": "Hartsville"}

CODES = dict(line.rsplit(" ", 1) for line in """Alabama al
Alaska ak
Arizona az
Arkansas ar
California ca
Colorado co
Connecticut ct
Delaware de
District of Columbia dc
Florida fl
Georgia ga
Hawaii hi
Idaho id
Illinois il
Indiana in
Iowa ia
Kansas ks
Kentucky ky
Louisiana la
Maine me
Maryland md
Massachusetts ma
Michigan mi
Minnesota mn
Mississippi ms
Missouri mo
Montana mt
Nebraska ne
Nevada nv
New Hampshire nh
New Jersey nj
New Mexico nm
New York ny
North Carolina nc
North Dakota nd
Ohio oh
Oklahoma ok
Oregon or
Pennsylvania pa
Rhode Island ri
South Carolina sc
South Dakota sd
Tennessee tn
Texas tx
Utah ut
Vermont vt
Virginia va
Washington wa
West Virginia wv
Wisconsin wi
Wyoming wy""".splitlines())


def read(name):
    return shapefile.Reader(str(SOURCE / f"{name}.shp"), encoding="utf-8", encodingErrors="replace")


def main():
    print("[cities] 1/3 state polygons", flush=True)
    codes, polygons, abroad = [], [], []
    for item in read("Admin1-Polygons").iterShapeRecords():
        polygon = shapely.make_valid(shape(item.shape.__geo_interface__))
        if item.record["ADMIN"].startswith("United States of"):
            codes.append(CODES[item.record["NAME"]])
            polygons.append(polygon)
        elif item.record["ADMIN"] in ("Canada", "Mexico"):
            abroad.append(polygon)

    print("[cities] 2/3 matching places to states", flush=True)
    places = [r.as_dict() for r in read("Populated-Places-Beta2").iterRecords()]
    points = shapely.points([p["longitude"] for p in places], [p["latitude"] for p in places])
    tree = shapely.STRtree(polygons)
    inside = dict(zip(*tree.query(points, predicate="within").tolist()))
    near = dict(zip(*tree.query_nearest(points, max_distance=OFFSHORE, all_matches=False).tolist()))
    foreign = set(shapely.STRtree(abroad).query(points, predicate="within")[0].tolist())
    state_of = {**{i: s for i, s in near.items() if i not in foreign}, **inside}

    by_state = {code: [] for code in sorted(codes)}
    dropped = 0
    for i, s in state_of.items():
        p = places[i]
        rank = int(p["scalerank"])
        if rank == 0 and p["name"] != "New York":
            if not (p["pop"] > 0 and p["min_zoom"] > 0):
                dropped += 1
                continue
            rank = UNRANKED
        name = NAMES.get(p["name"], " ".join(p["name"].split()))
        by_state[codes[s]].append([name, round(p["longitude"], 4), round(p["latitude"], 4), rank, p["pop"]])

    copies = 0
    for code, found in by_state.items():
        found.sort(key=lambda p: (p[3], -p[4]))
        kept = []
        for p in found:
            if any(k[0] == p[0] and abs(k[1] - p[1]) < SAME_PLACE and abs(k[2] - p[2]) < SAME_PLACE for k in kept):
                copies += 1
            else:
                kept.append(p)
        by_state[code] = [p[:4] for p in kept]

    print("[cities] 3/3 writing", flush=True)
    OUT.write_text(json.dumps(by_state, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    ranks = np.bincount([p[3] for found in by_state.values() for p in found])
    print(f"[cities] done: {ranks.sum():,} places by rank {ranks.tolist()}; left out {dropped} unranked and "
          f"{copies} copies; {OUT.stat().st_size / 1e3:.0f} KB", flush=True)


if __name__ == "__main__":
    main()
