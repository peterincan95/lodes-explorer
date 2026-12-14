"""
Profiles a state's big employment sites, as evidence for guessing who the employers are.

    python -P -u scripts/employer_sites.py wa [min_jobs]

Takes the WAC blocks with at least min_jobs jobs (default 2000), merges blocks within
MERGE_METRES of each other that share their top sector into sites (a campus spans
several blocks; a downtown of mixed employers stays apart), and writes
analysis/<state>_employer_sites.csv with, per site:

  jobs, blocks, city (Census place, else county subdivision), county, lat/lon (job-weighted)
  sectors    top three NAICS sectors and their share of jobs
  public     share of jobs that aren't private (1 - JT02 / JT00 jobs): government, mostly
  firm500    share of private jobs at firms with 500+ employees (CFS05, JT02 file)
  firmOld    share of private jobs at firms 11+ years old (CFA05, JT02 file)
  highPay    share of jobs earning over $3,333 a month (CE03)

LODES leaves out uniformed military jobs, and defence sites don't show up as big
employment blocks at all (no Joint Base Lewis-McChord or Puget Sound Naval Shipyard in
Washington), so there's no military column.

Reads the WAC file and crosswalk from Data/ as prep_data.py leaves them, and downloads
the private-jobs WAC file (JT02), the only one with firm size and age filled in.
"""

import csv
import gzip
import sys
from pathlib import Path

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv as pcsv

sys.path.insert(0, str(Path(__file__).resolve().parent))
from prep_data import DOWNLOADS, LODES, RAW, SECTORS, STATES, download  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
MERGE_METRES = 300

SECTOR_NAMES = [
    "Agriculture", "Mining", "Utilities", "Construction", "Manufacturing", "Wholesale",
    "Retail", "Transport/warehousing", "Information", "Finance", "Real estate",
    "Professional services", "Management of companies", "Admin/support", "Education",
    "Health care", "Arts/recreation", "Food/lodging", "Other services", "Public administration",
]


def read(path, columns, types=None):
    options = pcsv.ConvertOptions(include_columns=columns, column_types=types or {})
    if path.suffix == ".gz":
        with gzip.open(path, "rb") as f:
            return pcsv.read_csv(f, convert_options=options)
    return pcsv.read_csv(path, convert_options=options)


def find(state, name):
    for candidate in (RAW / name, RAW / f"{name}.gz", DOWNLOADS / state / f"{name}.gz"):
        if candidate.is_file():
            return candidate
    raise SystemExit(f"{name} not found; run prep_data.py {state} first")


def main():
    state = sys.argv[1] if len(sys.argv) > 1 else "wa"
    min_jobs = int(sys.argv[2]) if len(sys.argv) > 2 else 2000
    year = STATES[state]["year"]
    from pyproj import Transformer
    to_map = Transformer.from_crs("EPSG:4269", STATES[state]["crs"], always_xy=True)

    print(f"[sites] reading {state} WAC", flush=True)
    wac = read(find(state, f"{state}_wac_S000_JT00_{year}.csv"), ["w_geocode", "C000", "CE03"] + SECTORS,
               {"w_geocode": pa.string()})
    wac = wac.filter(pc.greater_equal(wac["C000"], min_jobs))
    name = f"{state}_wac_S000_JT02_{year}.csv.gz"
    firms = read(download(f"{LODES}/{state}/wac/{name}", DOWNLOADS / state / name),
                 ["w_geocode", "C000", "CFS05", "CFA05"], {"w_geocode": pa.string()})
    in_firms = pc.index_in(wac["w_geocode"], value_set=firms["w_geocode"])
    firm_col = lambda c: np.where(in_firms.is_valid().to_numpy(zero_copy_only=False),
                                  firms[c].to_numpy()[in_firms.fill_null(0).to_numpy()], 0).astype(float)
    private_jobs, big_firm, old_firm = firm_col("C000"), firm_col("CFS05"), firm_col("CFA05")
    print(f"[sites] {wac.num_rows} blocks with {min_jobs:,}+ jobs", flush=True)

    print("[sites] reading crosswalk", flush=True)
    names = ["tabblk2020", "blklatdd", "blklondd", "stplcname", "ctycsubname", "ctyname", "trctname"]
    xwalk = read(find(state, f"{state}_xwalk.csv"), names, {n: pa.string() for n in names[:1] + names[3:]})
    at = pc.index_in(wac["w_geocode"], value_set=xwalk["tabblk2020"]).to_numpy().astype(int)
    col = lambda name: xwalk[name].to_numpy(zero_copy_only=False)[at]
    lat, lon = col("blklatdd").astype(float), col("blklondd").astype(float)
    x, y = to_map.transform(lon, lat)
    jobs = wac["C000"].to_numpy().astype(float)

    # Sites: blocks within MERGE_METRES of another block of the same site.
    n = len(jobs)
    parent = list(range(n))
    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    top_sector = np.argmax(np.stack([wac[c].to_numpy() for c in SECTORS], axis=1), axis=1)
    for i in range(n):
        near = np.nonzero((np.hypot(x - x[i], y - y[i]) <= MERGE_METRES) & (top_sector == top_sector[i]))[0]
        for j in near:
            parent[root(j)] = root(i)
    groups = {}
    for i in range(n):
        groups.setdefault(root(i), []).append(i)
    print(f"[sites] {len(groups)} sites", flush=True)

    sum_of = lambda name, members: float(wac[name].to_numpy()[members].sum())
    rows = []
    for members in groups.values():
        members = np.array(members)
        total = jobs[members].sum()
        by_sector = np.array([sum_of(c, members) for c in SECTORS])
        top = np.argsort(-by_sector)[:3]
        private = private_jobs[members].sum()
        biggest = members[np.argmax(jobs[members])]
        place = col("stplcname")[biggest] or col("ctycsubname")[biggest]
        rows.append({
            "jobs": int(total),
            "blocks": len(members),
            "city": place,
            "county": col("ctyname")[biggest],
            "lat": round(float((lat[members] * jobs[members]).sum() / total), 5),
            "lon": round(float((lon[members] * jobs[members]).sum() / total), 5),
            "sectors": "; ".join(f"{SECTOR_NAMES[s]} {by_sector[s] / total:.0%}" for s in top if by_sector[s] > 0),
            "public": round(1 - private / total, 2),
            "firm500": round(big_firm[members].sum() / private, 2) if private else "",
            "firmOld": round(old_firm[members].sum() / private, 2) if private else "",
            "highPay": round(sum_of("CE03", members) / total, 2),
            "geocodes": " ".join(wac["w_geocode"].to_numpy(zero_copy_only=False)[members]),
        })
    rows.sort(key=lambda r: -r["jobs"])

    out = ROOT / "analysis" / f"{state}_employer_sites.csv"
    out.parent.mkdir(exist_ok=True)
    with open(out, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    print(f"[sites] wrote {out}", flush=True)


if __name__ == "__main__":
    main()
