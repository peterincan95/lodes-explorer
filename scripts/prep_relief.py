"""
Builds the shaded relief under the map, from Natural Earth's SR_HR_UD.

    python -P -u scripts/prep_relief.py

Reads Data/SR_HR_UD/ and the state polygons in Data/World-Base-Map-Shapefiles/ and writes to
public/data/:
  relief-us.webp, relief-ak.webp, relief-hi.webp   greys, equirectangular, about 1.2 km a pixel
  relief.json   {"flat": grey of level ground, "images": {name: [west, north, lonSpan, latSpan]}}

Everything outside the states (the Great Lakes included) is set to level ground, which the map
draws as its background, so the relief stops at the state lines.
"""

import json
import sys
from pathlib import Path

import numpy as np
import shapely
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT / "scripts"))
from prep_basemap import us_states  # noqa: E402

SOURCE = ROOT / "Data" / "SR_HR_UD" / "SR_HR_UD"
OUT = ROOT / "public" / "data"

FLAT = 215  # the source's grey for level ground
QUALITY = 92  # WebP, 0-100
# West, south, east, north in degrees. Alaska runs past 180 degrees west, to the end of the Aleutians.
AREAS = {"us": (-125, 24.3, -66.7, 49.6), "ak": (-188, 51, -129.8, 71.6), "hi": (-160.6, 18.7, -154.6, 22.4)}


def main():
    Image.MAX_IMAGE_PIXELS = None
    print("[relief] 1/2 reading", flush=True)
    grey = np.array(Image.open(SOURCE.with_suffix(".tif")))
    step, _, _, _, x0, y0 = map(float, SOURCE.with_suffix(".tfw").read_text().split())
    left, top = x0 - step / 2, y0 + step / 2  # the file places the first pixel's middle
    states = shapely.get_parts(shapely.union_all(us_states()[0]))

    images = {}
    for n, (name, (west, south, east, north)) in enumerate(AREAS.items(), 1):
        columns = np.arange(round((west - left) / step), round((east - left) / step))
        rows = np.arange(round((top - north) / step), round((top - south) / step))
        tile = grey[np.ix_(rows, columns % grey.shape[1])].astype(float)
        west, north = left + columns[0] * step, top - rows[0] * step
        mask = Image.new("L", (len(columns), len(rows)))
        draw = ImageDraw.Draw(mask)
        for state in states:
            for turn in (0, -360):  # the far Aleutians are at 172 degrees east in the polygons
                rings = [[((x + turn - west) / step - 0.5, (north - y) / step - 0.5) for x, y in shapely.get_coordinates(ring)]
                         for ring in (state.exterior, *state.interiors)]
                for k, ring in enumerate(rings):
                    draw.polygon(ring, fill=0 if k else 255)
        share = np.array(mask.filter(ImageFilter.GaussianBlur(0.7))) / 255
        path = OUT / f"relief-{name}.webp"
        Image.fromarray(np.round(FLAT + (tile - FLAT) * share).astype(np.uint8)).save(path, quality=QUALITY, method=6)
        images[name] = [round(v, 6) for v in (west, north, len(columns) * step, len(rows) * step)]
        print(f"[relief] 2/2 {n}/{len(AREAS)} {path.name}: {len(columns)} x {len(rows)}, {path.stat().st_size / 1e6:.2f} MB", flush=True)
    (OUT / "relief.json").write_text(json.dumps({"flat": FLAT, "images": images}, separators=(",", ":")))


if __name__ == "__main__":
    main()
