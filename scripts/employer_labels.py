"""
Turns a state's employer guesses into map labels.

    python -P scripts/employer_labels.py wa

Reads analysis/<state>_employer_guesses.csv (see employer_sites.py), keeps the high and
medium confidence guesses, and adds them to public/data/<state>/meta.json as `employers`:
a list of [name, x, y, jobs], most jobs first, with x, y quantized like the blocks. Run it
again after prep_data.py, which rewrites meta.json. Names drop their parenthetical ("Boeing (Everett factory)" is "Boeing").
"""

import csv
import json
import re
import sys
from pathlib import Path

from pyproj import Transformer

sys.path.insert(0, str(Path(__file__).resolve().parent))
from prep_data import OUT, STATES  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
KEEP = {"high", "medium"}


def main():
    state = sys.argv[1] if len(sys.argv) > 1 else "wa"
    meta_path = OUT / state / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    e = meta["extent"]
    to_map = Transformer.from_crs("EPSG:4269", STATES[state]["crs"], always_xy=True)
    quantize = lambda v, lo: max(0, min(65535, round((v - lo) / e["span"] * 65535)))

    labels = []
    with open(ROOT / "analysis" / f"{state}_employer_guesses.csv", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            if row["confidence"] not in KEEP or not row["guess1"]:
                continue
            x, y = to_map.transform(float(row["lon"]), float(row["lat"]))
            name = re.sub(r"\s*\(.*\)$", "", row["guess1"]).strip()
            labels.append([name, quantize(x, e["x0"]), quantize(y, e["y0"]), int(row["jobs"])])
    labels.sort(key=lambda label: -label[3])

    meta["employers"] = labels
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[employers] {len(labels)} labels added to {meta_path}")


if __name__ == "__main__":
    main()
