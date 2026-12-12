"""
Builds the app's data for one state from LODES8 origin-destination files.

    python -P -u scripts/prep_data.py ca

Reads the state's main OD file (all jobs, JT00) from Data/, downloading it if it's missing,
along with the state's block crosswalk (block internal points) and the Census state outline.
Writes public/data/<state>/:

  meta.json      projection, extent, counts, chunk list and the state outline
  blocks.bin     Uint16 x, y per block, quantized over the extent (projected metres)
  points.bin     Uint32 workers, then Uint32 residents, per block (all pairs, not a sample)
  lines-NNN.bin  CHUNK_SIZE lines each, 6 bytes a line (see pack_lines)

Lines are shuffled once, with a fixed seed, before chunking, so any prefix of the
chunks is a uniform random sample. The app culls by drawing the first N lines.

Left out for now: pairs whose home is out of state (the aux file). Pairs whose home and
work are the same block have no line, but count towards the block's point totals.
"""

import gzip
import io
import json
import sys
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as pcsv
import shapefile  # pyshp
from pyproj import Transformer
from shapely.geometry import MultiPolygon, Polygon, shape

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "Data"
DOWNLOADS = RAW / "downloads"
OUT = ROOT / "public" / "data"

LODES = "https://lehd.ces.census.gov/data/lodes/LODES8"
STATE_OUTLINES = "https://www2.census.gov/geo/tiger/GENZ2024/shp/cb_2024_us_state_500k.zip"

# Each state's projection, chosen to suit its shape.
STATES = {
    "ca": {"fips": "06", "epsg": 3310, "year": 2024},  # California Albers
}

CHUNK_SIZE = 1_000_000
SEED = 20261212
INDEX_BITS = 20  # bits per block index in a packed line
OUTLINE_TOLERANCE = 250  # metres; the outline is simplified to this


def stage(text):
    print(f"[prep] {text}", flush=True)


def download(url, dest):
    if dest.exists():
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    stage(f"downloading {url}")
    part = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url) as response, open(part, "wb") as out:
        total = int(response.headers.get("Content-Length") or 0)
        done = 0
        while chunk := response.read(1 << 20):
            out.write(chunk)
            done += len(chunk)
            if total:
                print(f"\r  {done / 1e6:,.0f} / {total / 1e6:,.0f} MB", end="", flush=True)
        print(flush=True)
    part.rename(dest)
    return dest


def find_od(state, year):
    """The main OD file: as the user left it in Data/ (a CSV, or a folder holding one), or downloaded."""
    name = f"{state}_od_main_JT00_{year}.csv"
    for candidate in (RAW / name / name, RAW / name, RAW / f"{name}.gz"):
        if candidate.is_file():
            return candidate
    return download(f"{LODES}/{state}/od/{name}.gz", DOWNLOADS / state / f"{name}.gz")


def read_csv(path, columns, types):
    options = pcsv.ConvertOptions(include_columns=columns, column_types=types)
    if path.suffix == ".gz":
        with gzip.open(path, "rb") as f:
            return pcsv.read_csv(f, convert_options=options)
    return pcsv.read_csv(path, convert_options=options)


def pack_lines(home, work, count):
    """
    Three Uint16s a line: the low 16 bits of the home and work block indexes, then
    home's top 4 bits, work's top 4 bits (shifted 4) and the count (shifted 8, capped at 255).
    """
    packed = np.empty((len(home), 3), dtype="<u2")
    packed[:, 0] = home & 0xFFFF
    packed[:, 1] = work & 0xFFFF
    packed[:, 2] = (home >> 16) | ((work >> 16) << 4) | (np.minimum(count, 255) << 8)
    return packed


def main():
    state = sys.argv[1] if len(sys.argv) > 1 else "ca"
    info = STATES[state]
    year = info["year"]
    out = OUT / state
    out.mkdir(parents=True, exist_ok=True)

    stage("1/6 reading OD pairs")
    od_path = find_od(state, year)
    od = read_csv(od_path, ["w_geocode", "h_geocode", "S000"],
                  {"w_geocode": pa.string(), "h_geocode": pa.string(), "S000": pa.int32()})
    stage(f"  {od.num_rows:,} pairs, {pc.sum(od['S000']).as_py():,} jobs")

    stage("2/6 indexing blocks and totalling them")
    blocks = pc.unique(pa.chunked_array(od["w_geocode"].chunks + od["h_geocode"].chunks))
    if len(blocks) >= 1 << INDEX_BITS:
        raise SystemExit(f"{len(blocks):,} blocks won't fit in {INDEX_BITS}-bit indexes")
    home = pc.index_in(od["h_geocode"], value_set=blocks).to_numpy().astype(np.uint32)
    work = pc.index_in(od["w_geocode"], value_set=blocks).to_numpy().astype(np.uint32)
    count = od["S000"].to_numpy().astype(np.uint32)
    stage(f"  {len(blocks):,} blocks")
    workers = np.bincount(work, weights=count, minlength=len(blocks)).astype("<u4")
    residents = np.bincount(home, weights=count, minlength=len(blocks)).astype("<u4")
    np.concatenate([workers, residents]).tofile(out / "points.bin")
    stage(f"  most workers in a block {workers.max():,}, most residents {residents.max():,}")
    keep = home != work
    home, work, count = home[keep], work[keep], count[keep]
    stage(f"  {len(home):,} lines after dropping same-block pairs")

    stage("3/6 placing blocks")
    xwalk_path = download(f"{LODES}/{state}/{state}_xwalk.csv.gz", DOWNLOADS / state / f"{state}_xwalk.csv.gz")
    xwalk = read_csv(xwalk_path, ["tabblk2020", "blklatdd", "blklondd"],
                     {"tabblk2020": pa.string(), "blklatdd": pa.float64(), "blklondd": pa.float64()})
    at = pc.index_in(blocks, value_set=xwalk["tabblk2020"])
    if at.null_count:
        raise SystemExit(f"{at.null_count:,} blocks are missing from the crosswalk")
    at = at.to_numpy().astype(np.int64)
    lat = xwalk["blklatdd"].to_numpy()[at]
    lon = xwalk["blklondd"].to_numpy()[at]
    to_map = Transformer.from_crs("EPSG:4269", f"EPSG:{info['epsg']}", always_xy=True)
    x, y = to_map.transform(lon, lat)

    stage("4/6 outline")
    zip_path = download(STATE_OUTLINES, DOWNLOADS / "cb_2024_us_state_500k.zip")
    with zipfile.ZipFile(zip_path) as z:
        files = {n.rsplit(".", 1)[1]: io.BytesIO(z.read(n)) for n in z.namelist() if n.startswith("cb_2024_us_state_500k.")}
    reader = shapefile.Reader(shp=files["shp"], dbf=files["dbf"], shx=files["shx"])
    record = next(r for r in reader.iterShapeRecords() if r.record["STATEFP"] == info["fips"])
    outline = shape(record.shape.__geo_interface__)
    outline = MultiPolygon([Polygon([to_map.transform(*p) for p in poly.exterior.coords])
                            for poly in getattr(outline, "geoms", [outline])])
    outline = outline.simplify(OUTLINE_TOLERANCE)

    # The extent covers the blocks and the outline, so both quantize alike.
    x0, y0, x1, y1 = outline.bounds
    x0, y0 = min(x0, x.min()), min(y0, y.min())
    x1, y1 = max(x1, x.max()), max(y1, y.max())
    span = max(x1 - x0, y1 - y0)
    quantize = lambda v, lo: np.round((np.asarray(v) - lo) / span * 65535).astype("<u2")
    qx, qy = quantize(x, x0), quantize(y, y0)
    np.stack([qx, qy], axis=1).tofile(out / "blocks.bin")
    rings = []
    for poly in getattr(outline, "geoms", [outline]):
        cx, cy = poly.exterior.xy
        if len(cx) < 4:
            continue
        rings.append(np.stack([quantize(cx, x0), quantize(cy, y0)], axis=1).ravel().tolist())

    stage("5/6 shuffling")
    order = np.random.default_rng(SEED).permutation(len(home))
    home, work, count = home[order], work[order], count[order]

    stage("6/6 writing chunks")
    for old in out.glob("lines-*.bin"):
        old.unlink()
    chunks = []
    total = len(home)
    for n, start in enumerate(range(0, total, CHUNK_SIZE)):
        end = min(start + CHUNK_SIZE, total)
        name = f"lines-{n:03d}.bin"
        pack_lines(home[start:end], work[start:end], count[start:end]).tofile(out / name)
        chunks.append({"file": name, "count": end - start})
        print(f"\r  {end:,} / {total:,}", end="", flush=True)
    print(flush=True)

    meta = {
        "state": state,
        "year": year,
        "epsg": info["epsg"],
        # Quantized 0–65535 values map to x0 + q / 65535 * span (and the same for y).
        "extent": {"x0": x0, "y0": y0, "x1": x1, "y1": y1, "span": span},
        "blockCount": len(blocks),
        "lineCount": total,
        "jobCount": int(count.sum()),
        "maxCount": int(count.max()),
        "maxWorkers": int(workers.max()),
        "maxResidents": int(residents.max()),
        "chunkSize": CHUNK_SIZE,
        "chunks": chunks,
        "outline": rings,
    }
    (out / "meta.json").write_text(json.dumps(meta))
    size = sum(f.stat().st_size for f in out.iterdir())
    stage(f"done: {total:,} lines, {len(blocks):,} blocks, {size / 1e6:,.1f} MB in {out}")


if __name__ == "__main__":
    main()
