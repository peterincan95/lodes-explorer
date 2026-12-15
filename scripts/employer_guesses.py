"""
Joins a state's employer guesses to its site profiles.

    python -P scripts/employer_guesses.py ca

Reads analysis/<state>_employer_sites.csv (from employer_sites.py) and the guesses in
analysis/guesses/<state>.txt, one line per site in rank order:

    rank|guess 1|guess 2|confidence|note

Confidence is high, medium, low or mixed (no single employer). The note says what the
guess rests on beyond the profile, usually the place. Writes
analysis/<state>_employer_guesses.csv, each guess with its site's evidence, and a readable
list, analysis/<state>_employer_guesses.md. employer_labels.py then turns the high and
medium ones into map labels.
"""

import csv
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANALYSIS = ROOT / "analysis"
LEVELS = ["high", "medium", "low", "mixed"]
TITLES = {"high": "High confidence", "medium": "Medium confidence", "low": "Low confidence",
          "mixed": "Mixed: no single employer"}


def read_guesses(path):
    guesses = {}
    for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split("|")
        if len(parts) != 5:
            sys.exit(f"{path.name}:{number}: expected 5 fields, got {len(parts)}: {line}")
        rank, guess1, guess2, confidence, note = (p.strip() for p in parts)
        if confidence not in LEVELS:
            sys.exit(f"{path.name}:{number}: unknown confidence {confidence!r}")
        if confidence in ("high", "medium") and not guess1:
            sys.exit(f"{path.name}:{number}: a {confidence} guess needs a name")
        guesses[int(rank)] = (guess1, guess2, confidence, note)
    return guesses


def main():
    state = sys.argv[1] if len(sys.argv) > 1 else "ca"
    sites = list(csv.DictReader(open(ANALYSIS / f"{state}_employer_sites.csv", encoding="utf-8")))
    guesses = read_guesses(ANALYSIS / "guesses" / f"{state}.txt")
    missing = [k for k in range(1, len(sites) + 1) if k not in guesses]
    if missing or len(guesses) != len(sites):
        sys.exit(f"{len(sites)} sites but {len(guesses)} guesses; missing ranks {missing[:10]}")

    rows = []
    for rank, site in enumerate(sites, 1):
        guess1, guess2, confidence, note = guesses[rank]
        if confidence == "mixed" and not guess1:
            guess1 = "Mixed (many employers)"
        city = site["city"].removesuffix(f", {state.upper()}").removesuffix(" city").removesuffix(" CDP")
        rows.append({
            "rank": rank, "jobs": site["jobs"], "city": city, "lat": site["lat"], "lon": site["lon"],
            "guess1": guess1, "guess2": guess2, "confidence": confidence, "note": note,
            "sectors": site["sectors"], "public": site["public"], "firm500": site["firm500"],
            "highPay": site["highPay"], "geocodes": site["geocodes"],
        })

    out = ANALYSIS / f"{state}_employer_guesses.csv"
    with open(out, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    total = sum(int(r["jobs"]) for r in rows)
    year = json.loads((ANALYSIS.parent / "public" / "data" / state / "meta.json").read_text(encoding="utf-8"))["year"]
    lines = [f"# {state.upper()} employer guesses", "",
             f"The biggest workplace sites in the {year} LODES table, down to {min(int(r['jobs']) for r in rows):,} jobs: {len(rows)} sites, {total:,} jobs.",
             "Guesses come from each site's LODES profile (sector mix, public share, share at 500+ employee firms, pay) and its location, with no web lookups.",
             f"Built by `scripts/employer_sites.py` and `scripts/employer_guesses.py`; full evidence in `{out.name}`.", ""]
    for level in LEVELS:
        group = [r for r in rows if r["confidence"] == level]
        lines += [f"## {TITLES[level]} ({len(group)} sites, {sum(int(r['jobs']) for r in group):,} jobs)", "",
                  "| # | Jobs | City | Likely employer | Second | Note | Top sectors |", "|---|---|---|---|---|---|---|"]
        for r in group:
            lines.append(f"| {r['rank']} | {int(r['jobs']):,} | {r['city']} | {r['guess1']} | {r['guess2']} | {r['note']} | {r['sectors']} |")
        lines.append("")
    (ANALYSIS / f"{state}_employer_guesses.md").write_text("\n".join(lines), encoding="utf-8", newline="\n")

    counts = Counter(r["confidence"] for r in rows)
    jobs = Counter()
    for r in rows:
        jobs[r["confidence"]] += int(r["jobs"])
    for level in LEVELS:
        print(f"[guesses] {level:6} {counts[level]:4} sites {jobs[level]:>10,} jobs")
    print(f"[guesses] wrote {out}")


if __name__ == "__main__":
    main()
