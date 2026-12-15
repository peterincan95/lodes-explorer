"""
Builds the app's data for one state from LODES8 origin-destination files.

    python -P -u scripts/prep_data.py ca

Reads the state's OD files (all jobs, JT00) from Data/, downloading what's missing, along
with its neighbours' aux OD files and all their block crosswalks (block internal points).
Writes public/data/<state>/:

  meta.json      bounds, counts, chunk list, cities and towns, county names
  blocks.bin     Uint16 longitude, latitude per block, quantized over the bounds
  fips.bin       Float64 per block: its 15-digit FIPS code. Read one at a time with Range requests,
                 so it's uploaded without gzip.
  points.bin     Uint32 workers, then Uint32 residents, per block (all pairs, not a sample)
  sectors.bin    each block's jobs by NAICS sector, from the WAC table, sparse:
                 Uint32 offsets (blocks + 1), Uint32 jobs, then Uint8 sector (0–19 for CNS01–CNS20)
  lines-NNN.bin  CHUNK_SIZE lines each, 6 bytes a line (see pack_lines)
  links.bin      every block's lines, for showing one block's: Uint32 offsets (blocks + 1),
                 then a Uint32 per line end (see write_links). Read with Range requests,
                 so it's uploaded without gzip.

Lines are shuffled once, with a fixed seed, before chunking, so any prefix of the
chunks is a uniform random sample. The app culls by drawing the first N lines.

Pairs across a border with a neighbouring state are in with the rest, both ways: people who
work in the state and live next door (the state's aux OD file), and the reverse (the
neighbours' aux files). Pairs with any other state are left out, as many are far too long to
be commutes. The neighbours' blocks come last, with totals of 0, so they have no point.

Pairs whose home and work are the same block have no line, but count towards the block's
point totals.
"""

import csv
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

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "Data"
DOWNLOADS = RAW / "downloads"
OUT = ROOT / "public" / "data"

LODES = "https://lehd.ces.census.gov/data/lodes/LODES8"
# TIGER/Line places (names and internal points) and the Census population estimates, whose
# summary level 162 rows are the incorporated places: cities and towns.
PLACES = "https://www2.census.gov/geo/tiger/TIGER2024/PLACE/tl_2024_{fips}_place.zip"
POPULATIONS = "https://www2.census.gov/programs-surveys/popest/datasets/2020-2024/cities/totals/sub-est2024_{fips_number}.csv"

# Each state's projection (only for measuring distances in metres, as the map is a globe) and
# the states it shares a border with.
STATES = {
    "ca": {"fips": "06", "crs": "EPSG:3310", "year": 2024, "neighbors": ["az", "nv", "or"]},  # California Albers
    "fl": {"fips": "12", "crs": "EPSG:3086", "year": 2024, "neighbors": ["al", "ga"]},  # Florida GDL Albers
    "sc": {"fips": "45", "crs": "EPSG:32133", "year": 2024, "neighbors": ["ga", "nc"]},  # South Carolina state plane (one zone)
    "tx": {"fips": "48", "crs": "EPSG:3083", "year": 2024, "neighbors": ["ar", "la", "nm", "ok"]},  # Texas Centric Albers
    # Washington's state plane has two zones, so a Lambert conic over both, its standard
    # parallels those of the North and South zones' outer edges.
    "wa": {"fips": "53", "year": 2024, "neighbors": ["id", "or"],
           "crs": "+proj=lcc +lat_1=45.83333 +lat_2=48.73333 +lat_0=45.33333 +lon_0=-120.5 +datum=NAD83 +units=m +no_defs"},
}

# WAC job counts by 2-digit NAICS sector, CNS01–CNS20.
SECTORS = [f"CNS{i:02d}" for i in range(1, 21)]

CHUNK_SIZE = 1_000_000
SEED = 20261212
INDEX_BITS = 20  # bits per block index in a packed line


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


def find_wac(state, year):
    """The workplace area characteristics (all jobs): in Data/ if the user left it there, or downloaded."""
    name = f"{state}_wac_S000_JT00_{year}.csv"
    for candidate in (RAW / name / name, RAW / name, RAW / f"{name}.gz"):
        if candidate.is_file():
            return candidate
    return download(f"{LODES}/{state}/wac/{name}.gz", DOWNLOADS / state / f"{name}.gz")


def find_od(state, year, part="main"):
    """An OD file, main or aux: as the user left it in Data/ (a CSV, or a folder holding one), or downloaded."""
    name = f"{state}_od_{part}_JT00_{year}.csv"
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


def read_od(path):
    return read_csv(path, ["w_geocode", "h_geocode", "S000"],
                    {"w_geocode": pa.string(), "h_geocode": pa.string(), "S000": pa.int32()})


def read_crosswalk(state):
    path = download(f"{LODES}/{state}/{state}_xwalk.csv.gz", DOWNLOADS / state / f"{state}_xwalk.csv.gz")
    return read_csv(path, ["tabblk2020", "blklatdd", "blklondd", "stplc", "st", "cty", "ctyname"],
                    {"tabblk2020": pa.string(), "blklatdd": pa.float64(), "blklondd": pa.float64(), "stplc": pa.string(),
                     "st": pa.string(), "cty": pa.string(), "ctyname": pa.string()})


def read_border_pairs(state, info, neighbor_fips):
    """The pairs between the state and its neighbours: from its own aux file, and from each of theirs."""
    in_state = lambda column, fips: pc.is_in(pc.utf8_slice_codeunits(column, 0, 2), value_set=pa.array(fips))
    inbound = read_od(find_od(state, info["year"], "aux"))
    inbound = inbound.filter(in_state(inbound["h_geocode"], neighbor_fips))
    stage(f"  {inbound.num_rows:,} pairs live next door and work here")
    parts = [inbound]
    for neighbor in info["neighbors"]:
        outbound = read_od(find_od(neighbor, info["year"], "aux"))
        outbound = outbound.filter(in_state(outbound["h_geocode"], [info["fips"]]))
        stage(f"  {outbound.num_rows:,} pairs live here and work in {neighbor}")
        parts.append(outbound)
    return pa.concat_tables(parts)


def write_sectors(wac, blocks, path):
    """Each block's jobs by sector, sparse (see the module docstring). Returns the entry count."""
    at = pc.index_in(wac["w_geocode"], value_set=blocks).to_numpy().astype(np.int64)
    jobs = np.stack([wac[c].to_numpy() for c in SECTORS], axis=1).astype(np.uint32)
    rows, sectors = np.nonzero(jobs)
    block = at[rows]
    order = np.lexsort((sectors, block))
    block, sectors, counts = block[order], sectors[order], jobs[rows, sectors][order]
    offsets = np.zeros(len(blocks) + 1, dtype="<u4")
    np.add.at(offsets, block + 1, 1)
    offsets = np.cumsum(offsets).astype("<u4")
    with open(path, "wb") as f:
        offsets.tofile(f)
        counts.astype("<u4").tofile(f)
        sectors.astype("u1").tofile(f)
    return len(counts)


def write_links(home, work, count, block_count, path):
    """
    Each block's lines, both ends, so the app can fetch one block's. A Uint32 per line end:
    the other block's index (bits 0–19), 1 at bit 20 when this block is the home end, and
    the count (bits 21–31, capped at 2047). Grouped by block, after an offset table.
    """
    block = np.concatenate([work, home])
    other = np.concatenate([home, work]).astype(np.uint32)
    is_home = np.concatenate([np.zeros(len(home), np.uint32), np.ones(len(home), np.uint32)])
    both = np.concatenate([count, count]).astype(np.uint32)
    entries = other | (is_home << INDEX_BITS) | (np.minimum(both, 2047) << (INDEX_BITS + 1))
    order = np.argsort(block, kind="stable")
    offsets = np.zeros(block_count + 1, dtype="<u4")
    offsets[1:] = np.cumsum(np.bincount(block, minlength=block_count))
    with open(path, "wb") as f:
        offsets.tofile(f)
        entries[order].astype("<u4").tofile(f)
    return len(entries)


def read_places(state, fips):
    """
    The state's cities and towns: TIGER/Line places joined to their 2024 population
    estimates, as (GEOID, name, longitude, latitude of TIGER's internal point, population),
    most populous first.
    """
    zip_path = download(PLACES.format(fips=fips), DOWNLOADS / state / f"tl_2024_{fips}_place.zip")
    pop_path = download(POPULATIONS.format(fips_number=int(fips)), DOWNLOADS / state / f"sub-est2024_{int(fips)}.csv")
    populations = {}
    with open(pop_path, encoding="latin-1", newline="") as f:
        for row in csv.DictReader(f):
            if row["SUMLEV"] == "162":
                populations[row["STATE"] + row["PLACE"]] = int(row["POPESTIMATE2024"])
    with zipfile.ZipFile(zip_path) as z:
        dbf = next(n for n in z.namelist() if n.endswith(".dbf"))
        reader = shapefile.Reader(dbf=io.BytesIO(z.read(dbf)))
        rows = [(r["GEOID"], r["NAME"], float(r["INTPTLON"]), float(r["INTPTLAT"]), populations[r["GEOID"]])
                for r in reader.iterRecords(fields=["NAME", "GEOID", "INTPTLAT", "INTPTLON"])
                if r["GEOID"] in populations]
    if len(rows) != len(populations):
        stage(f"  warning: {len(populations) - len(rows)} cities and towns have no TIGER place")
    rows.sort(key=lambda r: -r[4])
    return rows


def place_points(places, block_place, x, y, people, to_map):
    """
    Where to label each place, as (name, x, y, population) in map metres: the block nearest
    its centre of population (blocks weighted by residents plus workers). TIGER's internal
    point covers the place's water too, which puts some (San Francisco) out at sea; a block
    is always on land, in the part where people are. Places with no blocks keep that point.
    """
    codes, inverse = np.unique(block_place, return_inverse=True)
    weight = people.astype(np.float64)
    total = np.bincount(inverse, weights=weight)
    mean_x = np.bincount(inverse, weights=weight * x) / np.maximum(total, 1)
    mean_y = np.bincount(inverse, weights=weight * y) / np.maximum(total, 1)
    order = np.argsort(inverse, kind="stable")
    starts = np.searchsorted(inverse[order], np.arange(len(codes) + 1))
    where = {code: k for k, code in enumerate(codes)}
    fallback = 0
    for geoid, name, lon, lat, pop in places:
        k = where.get(geoid)
        if k is None or total[k] == 0:
            fallback += 1
            px, py = to_map.transform(lon, lat)
            yield name, px, py, pop
            continue
        members = order[starts[k]:starts[k + 1]]
        nearest = members[np.argmin((x[members] - mean_x[k]) ** 2 + (y[members] - mean_y[k]) ** 2)]
        yield name, x[nearest], y[nearest], pop
    if fallback:
        stage(f"  {fallback} places have no blocks with people, so keep TIGER's internal point")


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

    stage("1/7 reading OD pairs")
    od = read_od(find_od(state, year))
    stage(f"  {od.num_rows:,} pairs, {pc.sum(od['S000']).as_py():,} jobs")
    neighbor_walks = [read_crosswalk(n) for n in info["neighbors"]]
    border = read_border_pairs(state, info, [w["st"][0].as_py() for w in neighbor_walks])
    od = pa.concat_tables([od, border])
    stage(f"  {border.num_rows:,} pairs across the border, {100 * border.num_rows / od.num_rows:.1f}% of all")

    stage("2/7 indexing blocks and totalling them")
    blocks = pc.unique(pa.chunked_array(od["w_geocode"].chunks + od["h_geocode"].chunks))
    is_here = pc.starts_with(blocks, info["fips"])
    neighbors = blocks.filter(pc.invert(is_here))
    blocks = blocks.filter(is_here)
    # Workplaces in the WAC table but in no pair here (all their workers live further away)
    # come after the state's other blocks, and the neighbours' blocks last.
    wac = read_csv(find_wac(state, year), ["w_geocode"] + SECTORS,
                   {"w_geocode": pa.string(), **{c: pa.int32() for c in SECTORS}})
    extra = pc.filter(wac["w_geocode"], pc.invert(pc.is_in(wac["w_geocode"], value_set=blocks)))
    blocks = pa.concat_arrays([blocks, extra.combine_chunks()])
    here = len(blocks)
    blocks = pa.concat_arrays([blocks, neighbors])
    stage(f"  {len(extra):,} WAC workplaces with no pair added, {len(neighbors):,} blocks next door")
    if len(blocks) >= 1 << INDEX_BITS:
        raise SystemExit(f"{len(blocks):,} blocks won't fit in {INDEX_BITS}-bit indexes")
    home = pc.index_in(od["h_geocode"], value_set=blocks).to_numpy().astype(np.uint32)
    work = pc.index_in(od["w_geocode"], value_set=blocks).to_numpy().astype(np.uint32)
    count = od["S000"].to_numpy().astype(np.uint32)
    stage(f"  {len(blocks):,} blocks")
    workers = np.bincount(work, weights=count, minlength=len(blocks)).astype("<u4")
    residents = np.bincount(home, weights=count, minlength=len(blocks)).astype("<u4")
    # What's known of the neighbours' blocks is only their part in this state, so they get no totals.
    workers[here:] = residents[here:] = 0
    np.concatenate([workers, residents]).tofile(out / "points.bin")
    stage(f"  most workers in a block {workers.max():,}, most residents {residents.max():,}")
    sector_entries = write_sectors(wac, blocks, out / "sectors.bin")
    stage(f"  {sector_entries:,} block-sector entries, {wac.num_rows:,} WAC workplaces")
    keep = home != work
    home, work, count = home[keep], work[keep], count[keep]
    stage(f"  {len(home):,} lines after dropping same-block pairs")

    stage("3/7 placing blocks")
    own_walk = read_crosswalk(state)
    xwalk = pa.concat_tables([own_walk, *neighbor_walks])
    at = pc.index_in(blocks, value_set=xwalk["tabblk2020"])
    if at.null_count:
        raise SystemExit(f"{at.null_count:,} blocks are missing from the crosswalk")
    at = at.to_numpy().astype(np.int64)
    lat = xwalk["blklatdd"].to_numpy()[at]
    lon = xwalk["blklondd"].to_numpy()[at]
    # A 15-digit code is under 2^53, so a Float64 holds it exactly.
    np.array(blocks.to_pylist(), dtype="<f8").tofile(out / "fips.bin")
    # County names without their ", CA".
    counties = {code: name.rsplit(",", 1)[0] for code, name in
                sorted(set(zip(own_walk["cty"].to_pylist(), own_walk["ctyname"].to_pylist())))}
    to_map = Transformer.from_crs("EPSG:4269", info["crs"], always_xy=True)
    x, y = to_map.transform(lon, lat)

    stage("4/7 cities and towns")
    west, south = float(lon.min()), float(lat.min())
    lon_span, lat_span = float(lon.max()) - west, float(lat.max()) - south
    # The states' places can lie just past the blocks' bounds (some are out at sea).
    quantize = lambda v, lo, span: np.clip(np.round((np.asarray(v) - lo) / span * 65535), 0, 65535).astype("<u2")
    np.stack([quantize(lon, west, lon_span), quantize(lat, south, lat_span)], axis=1).tofile(out / "blocks.bin")
    # The state alone, which is what the home view shows.
    home_bounds = {"west": float(lon[:here].min()), "south": float(lat[:here].min()),
                   "lonSpan": float(np.ptp(lon[:here])), "latSpan": float(np.ptp(lat[:here]))}
    block_place = xwalk["stplc"].to_numpy(zero_copy_only=False)[at[:here]]
    places = []
    for name, px, py, pop in place_points(read_places(state, info["fips"]), block_place, x[:here], y[:here],
                                            (workers + residents)[:here], to_map):
        plon, plat = to_map.transform(px, py, direction="INVERSE")
        places.append([name, int(quantize(plon, west, lon_span)), int(quantize(plat, south, lat_span)), pop])
    stage(f"  {len(places):,} cities and towns, largest {places[0][0]} ({places[0][3]:,})")

    stage("5/7 indexing each block's lines")
    stage(f"  {write_links(home, work, count, len(blocks), out / 'links.bin'):,} line ends")

    stage("6/7 shuffling")
    order = np.random.default_rng(SEED).permutation(len(home))
    home, work, count = home[order], work[order], count[order]

    stage("7/7 writing chunks")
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
        # Degrees. Quantized 0–65535 values map to west + q / 65535 * lonSpan, and south + q / 65535 * latSpan.
        "bounds": {"west": west, "south": south, "lonSpan": lon_span, "latSpan": lat_span},
        # The state without its neighbours' blocks, in degrees.
        "homeBounds": home_bounds,
        "blockCount": len(blocks),
        # Blocks from here on are the neighbours'.
        "ownBlockCount": here,
        "borderPairs": border.num_rows,
        "lineCount": total,
        "jobCount": int(count.sum()),
        "maxCount": int(count.max()),
        "maxWorkers": int(workers.max()),
        "maxResidents": int(residents.max()),
        "sectorEntries": sector_entries,
        "chunkSize": CHUNK_SIZE,
        "chunks": chunks,
        # Cities and towns, most populous first: name, quantized longitude, latitude, 2024 population.
        "places": places,
        # Names by 5-digit FIPS code, the start of each block's.
        "counties": counties,
    }
    (out / "meta.json").write_text(json.dumps(meta))
    size = sum(f.stat().st_size for f in out.iterdir())
    stage(f"done: {total:,} lines, {len(blocks):,} blocks, {size / 1e6:,.1f} MB in {out}")


if __name__ == "__main__":
    main()
