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
import re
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

# Each state's FIPS code and the states it borders: by land, or over water with a bridge or tunnel
# between them. Meeting at a corner (Arizona and Colorado) doesn't count, nor does a water border
# with no way across (Michigan and Illinois, Kentucky and Missouri, New York and Rhode Island).
STATES = {
    state: {"fips": fips, "neighbors": neighbors.split()}
    for state, fips, neighbors in [
        ("al", "01", "fl ga ms tn"), ("ak", "02", ""), ("az", "04", "ca nm nv ut"),
        ("ar", "05", "la mo ms ok tn tx"), ("ca", "06", "az nv or"), ("co", "08", "ks ne nm ok ut wy"),
        ("ct", "09", "ma ny ri"), ("de", "10", "md nj pa"), ("dc", "11", "md va"), ("fl", "12", "al ga"),
        ("ga", "13", "al fl nc sc tn"), ("hi", "15", ""), ("id", "16", "mt nv or ut wa wy"),
        ("il", "17", "ia in ky mo wi"), ("in", "18", "il ky mi oh"), ("ia", "19", "il mn mo ne sd wi"),
        ("ks", "20", "co mo ne ok"), ("ky", "21", "il in oh tn va wv"), ("la", "22", "ar ms tx"),
        ("me", "23", "nh"), ("md", "24", "dc de pa va wv"), ("ma", "25", "ct nh ny ri vt"),
        ("mi", "26", "in oh wi"), ("mn", "27", "ia nd sd wi"), ("ms", "28", "al ar la tn"),
        ("mo", "29", "ar ia il ks ne ok tn"), ("mt", "30", "id nd sd wy"), ("ne", "31", "co ia ks mo sd wy"),
        ("nv", "32", "az ca id or ut"), ("nh", "33", "ma me vt"), ("nj", "34", "de ny pa"),
        ("nm", "35", "az co ok tx"), ("ny", "36", "ct ma nj pa vt"), ("nc", "37", "ga sc tn va"),
        ("nd", "38", "mn mt sd"), ("oh", "39", "in ky mi pa wv"), ("ok", "40", "ar co ks mo nm tx"),
        ("or", "41", "ca id nv wa"), ("pa", "42", "de md nj ny oh wv"), ("ri", "44", "ct ma"),
        ("sc", "45", "ga nc"), ("sd", "46", "ia mn mt nd ne wy"), ("tn", "47", "al ar ga ky mo ms nc va"),
        ("tx", "48", "ar la nm ok"), ("ut", "49", "az co id nv wy"), ("vt", "50", "ma nh ny"),
        ("va", "51", "dc ky md nc tn wv"), ("wa", "53", "id or"), ("wv", "54", "ky md oh pa va"),
        ("wi", "55", "ia il mi mn"), ("wy", "56", "co id mt ne sd ut"),
    ]
}
for _state, _info in STATES.items():
    for _neighbor in _info["neighbors"]:
        assert _state in STATES[_neighbor]["neighbors"], f"{_state} and {_neighbor} must list each other"

# The newest year of data, and the states whose own stops earlier.
YEAR = 2024
OLDER_YEARS = {"ak": 2016, "mi": 2021}
for _state, _info in STATES.items():
    _info["year"] = OLDER_YEARS.get(_state, YEAR)

# States where towns and townships are the local governments people name, so they get labels
# alongside the cities. Elsewhere unincorporated places (CDPs) do.
TOWN_STATES = {"ct", "ma", "me", "nh", "nj", "pa", "ri", "vt"}

# Where a state's home view starts, if not at its westernmost block: Hawaii's, at Niihau, leaves
# out the small islands that run 1,700 km further west.
HOME_WEST = {"hi": -160.6}

# The LODES crosswalk names Connecticut's counties as its planning regions, but block codes
# (2020) start with its former counties' codes.
CT_COUNTIES = {"09001": "Fairfield County", "09003": "Hartford County", "09005": "Litchfield County",
               "09007": "Middlesex County", "09009": "New Haven County", "09011": "New London County",
               "09013": "Tolland County", "09015": "Windham County"}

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


def unwrap(lon):
    """Longitudes without a jump at 180 degrees: Alaska's westernmost islands go on past -180."""
    return np.where(lon > 0, lon - 360, lon)


def distance_map(lon, lat):
    """A projection for measuring distances in metres around these places, as the map itself is a globe."""
    lon, lat = unwrap(np.asarray(lon)), np.asarray(lat)
    return Transformer.from_crs("EPSG:4269", f"+proj=laea +lat_0={(lat.min() + lat.max()) / 2:.4f} "
                                f"+lon_0={(lon.min() + lon.max()) / 2:.4f} +datum=NAD83 +units=m +no_defs", always_xy=True)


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
    return read_csv(path, ["tabblk2020", "blklatdd", "blklondd", "stplc", "stplcname", "ctycsub", "st", "cty", "ctyname"],
                    {"tabblk2020": pa.string(), "blklatdd": pa.float64(), "blklondd": pa.float64(), "stplc": pa.string(),
                     "stplcname": pa.string(), "ctycsub": pa.string(), "st": pa.string(), "cty": pa.string(), "ctyname": pa.string()})


def read_border_pairs(state, info, neighbor_fips):
    """The pairs between the state and its neighbours: from its own aux file, and from each of theirs."""
    in_state = lambda column, fips: pc.is_in(pc.utf8_slice_codeunits(column, 0, 2), value_set=pa.array(fips, pa.string()))
    inbound = read_od(find_od(state, info["year"], "aux"))
    inbound = inbound.filter(in_state(inbound["h_geocode"], neighbor_fips))
    stage(f"  {inbound.num_rows:,} pairs live next door and work here")
    parts = [inbound]
    for neighbor in info["neighbors"]:
        # The state's own year, or the neighbour's newest if that's older.
        outbound = read_od(find_od(neighbor, min(info["year"], STATES[neighbor]["year"]), "aux"))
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


# Cities whose official names aren't what people call them, mostly those merged with their county.
CITY_NAMES = {
    "Nashville-Davidson": "Nashville", "Louisville/Jefferson County": "Louisville", "Lexington-Fayette": "Lexington",
    "Athens-Clarke County": "Athens", "Augusta-Richmond County": "Augusta", "Macon-Bibb County": "Macon",
    "Boise City": "Boise", "Urban Honolulu": "Honolulu", "Butte-Silver Bow": "Butte",
    "Anaconda-Deer Lodge County": "Anaconda", "Hartsville/Trousdale County": "Hartsville",
}


def common_name(name):
    name = re.sub(r"( city)? \(balance\)$", "", name)
    name = re.sub(r" (metropolitan|metro|unified|consolidated|urban county) government$", "", name)
    return CITY_NAMES.get(name, name)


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
        rows = [(r["GEOID"], common_name(r["NAME"]), float(r["INTPTLON"]), float(r["INTPTLAT"]), populations[r["GEOID"]])
                for r in reader.iterRecords(fields=["NAME", "GEOID", "INTPTLAT", "INTPTLON"])
                if r["GEOID"] in populations]
    if len(rows) != len(populations):
        stage(f"  warning: {len(populations) - len(rows)} cities and towns have no TIGER place")
    rows.sort(key=lambda r: -r[4])
    return rows


def read_towns(state, fips):
    """
    The working town and township governments, as (county and county subdivision code, name,
    population). Ones that are also a city or borough are left to read_places.
    """
    pop_path = DOWNLOADS / state / f"sub-est2024_{int(fips)}.csv"
    with open(pop_path, encoding="latin-1", newline="") as f:
        return [(row["STATE"] + row["COUNTY"] + row["COUSUB"],
                 re.sub(r" (town|township|plantation|gore|city|borough)$", "", row["NAME"]),
                 int(row["POPESTIMATE2024"]))
                for row in csv.DictReader(f) if row["SUMLEV"] == "061" and row["FUNCSTAT"] == "A"]


def unincorporated_places(walk_codes, walk_names, block_place, residents, places):
    """
    The Census's unincorporated places (CDPs), like read_places. They have no yearly population
    estimates, so each gets its employed residents (from the OD pairs) times the cities' own
    ratio of population to employed residents: close enough to rank labels by.
    """
    codes, inverse = np.unique(block_place, return_inverse=True)
    employed = dict(zip(codes, np.bincount(inverse, weights=residents)))
    ratio = sum(p[4] for p in places) / max(1, sum(employed.get(p[0], 0) for p in places))
    known = {p[0] for p in places}
    names = {code: name for code, name in zip(walk_codes, walk_names) if code not in known and name and " CDP" in name}
    return [(code, name.split(" CDP")[0], None, None, round(employed[code] * ratio))
            for code, name in names.items() if employed.get(code, 0) > 0]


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
            if lon is None:
                continue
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
    lon = unwrap(xwalk["blklondd"].to_numpy()[at])
    # A 15-digit code is under 2^53, so a Float64 holds it exactly.
    np.array(blocks.to_pylist(), dtype="<f8").tofile(out / "fips.bin")
    # County names without their ", CA".
    counties = {code: name.rsplit(",", 1)[0] for code, name in
                sorted(set(zip(own_walk["cty"].to_pylist(), own_walk["ctyname"].to_pylist())))}
    if state == "ct":
        counties = CT_COUNTIES
    unnamed = {b[:5] for b in blocks[:here].to_pylist()} - set(counties)
    if unnamed:
        raise SystemExit(f"no county names for {sorted(unnamed)}")
    to_map = distance_map(lon[:here], lat[:here])
    x, y = to_map.transform(lon, lat)

    stage("4/7 cities and towns")
    west, south = float(lon.min()), float(lat.min())
    lon_span, lat_span = float(lon.max()) - west, float(lat.max()) - south
    # The states' places can lie just past the blocks' bounds (some are out at sea).
    quantize = lambda v, lo, span: np.clip(np.round((np.asarray(v) - lo) / span * 65535), 0, 65535).astype("<u2")
    np.stack([quantize(lon, west, lon_span), quantize(lat, south, lat_span)], axis=1).tofile(out / "blocks.bin")
    # The state alone, which is what the home view shows.
    shown = lon[:here] > HOME_WEST.get(state, -360)
    if not shown.all():
        stage(f"  {(~shown).sum()} blocks, with {(workers + residents)[:here][~shown].sum():,} workers and residents, lie outside the home view")
    home_lon, home_lat = lon[:here][shown], lat[:here][shown]
    home_bounds = {"west": float(home_lon.min()), "south": float(home_lat.min()),
                   "lonSpan": float(np.ptp(home_lon)), "latSpan": float(np.ptp(home_lat))}
    column = lambda name: xwalk[name].to_numpy(zero_copy_only=False)
    block_place = column("stplc")[at[:here]]
    people = (workers + residents)[:here]
    named = read_places(state, info["fips"])
    found = [(named, block_place)]
    if state in TOWN_STATES:
        towns = [(code, name, None, None, pop) for code, name, pop in read_towns(state, info["fips"])]
        found.append((towns, column("ctycsub")[at[:here]]))
    else:
        found.append((unincorporated_places(own_walk["stplc"].to_pylist(), own_walk["stplcname"].to_pylist(),
                                            block_place, residents[:here], named), block_place))
    places = []
    for group, codes in found:
        stage(f"  {len(group):,} places to label")
        for name, px, py, pop in place_points(group, codes, x[:here], y[:here], people, to_map):
            plon, plat = to_map.transform(px, py, direction="INVERSE")
            places.append([name, int(quantize(unwrap(plon), west, lon_span)), int(quantize(plat, south, lat_span)), pop])
    places.sort(key=lambda p: -p[3])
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
