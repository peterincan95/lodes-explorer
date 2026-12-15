# LODES Explorer

Commute lines from the Census LODES8 origin-destination data: one line per home block → work block pair, blue at home, fading in the middle, orange at the workplace. Lines add up as light (WebGL2, half-float buffer, tone-mapped), so busy job centres glow.

Each state is its own map, picked from a menu (2024, all jobs), in a projection suited to it:

| State | Projection |
|---|---|
| California | California Albers (EPSG:3310) |
| Florida | Florida GDL Albers (EPSG:3086) |
| South Carolina | South Carolina state plane (EPSG:32133) |
| Texas | Texas Centric Albers (EPSG:3083) |
| Washington | Lambert conic over the North and South state plane zones (PROJ string in `prep_data.py`) |

## Data

```powershell
npm run prep -- ca
```

`scripts/prep_data.py` reads `Data/ca_od_main_JT00_2024.csv` (or downloads it), downloads the state's block crosswalk (block internal points) and the Census state outline into `Data/downloads/`, and writes `public/data/ca/`:

| File | Contents |
|---|---|
| `meta.json` | projection, extent, counts, chunk list, simplified state outline, cities and towns (TIGER/Line places with 2024 population estimates) |
| `blocks.bin` | Uint16 x, y per block, quantized over the extent |
| `points.bin` | Uint32 workers, then Uint32 residents, per block, over all pairs (not the sample) |
| `lines-NNN.bin` | 1M lines each, 6 bytes a line: 20-bit home and work block indexes and the worker count |
| `sectors.bin` | Each block's jobs by NAICS sector, from the WAC table: offsets, job counts, sector ids |
| `links.bin` | Every block's lines from the full table, read one block at a time with Range requests, so it's uploaded uncompressed |

The map has two views, switched by the toggle at the top left: the lines, or the blocks as points, coloured from `homeColor` to `workColor` by their share of residents and workers, with opacity from the two together. Each view loads its data the first time it's shown. Clicking a block opens a popup of its jobs by sector; in the lines view, its button shows only that block's lines.

Lines are shuffled once (fixed seed) before chunking, so the first N lines are a uniform random sample. The app culls by drawing the first `CONFIG.lineBudget`, and loads only the chunks it needs. Out-of-state homes (the aux file) are left out for now. Same-block pairs have no line, but count towards the points.

### Employer labels (all five states)

Italic labels name the likely employer at the biggest workplaces. They are educated guesses, not data: LODES doesn't name employers.

1. `python -P -u scripts/employer_sites.py <state>` groups blocks with 2,000+ jobs into sites (blocks within 300 m sharing a top sector) and profiles each from the WAC tables: sector mix, public share, share at 500+ employee firms, pay. It writes `analysis/<state>_employer_sites.csv`.
2. The guesses go in `analysis/guesses/<state>.txt`, one line per site in rank order: `rank|guess 1|guess 2|confidence|note`, with confidence high, medium, low or mixed (no single employer). They were made from each site's profile and location only.
3. `python -P scripts/employer_guesses.py <state>` joins them to the profiles: `analysis/<state>_employer_guesses.csv`, and a readable list in `<state>_employer_guesses.md`. (Washington's guesses predate this step and live only in its CSV.)
4. `python -P scripts/employer_labels.py <state>` adds the high and medium confidence guesses to `meta.json` as `employers`. Run it again after `prep_data.py`, which rewrites `meta.json`.

The labels are drawn after the city labels, which keep their place where they overlap, and come in by jobs as you zoom (`employerLabelMinJobs`, `employerLabelZoomPower`). Each label sits beside its workplace, on the first free side of right, left, below and above. Military bases aren't in LODES, so none appear. Some sites are payroll, staffing or home care offices that report workers who work elsewhere; those are kept low confidence and unlabelled, except the two Burbank film payroll companies.

Python needs `numpy`, `pyarrow`, `pyproj`, `pyshp` and `shapely`.

The live site loads the data from Cloudflare R2 (bucket `lodes-explorer-data`, at `lodes-explorer-data.peteratwoodmaps.com`). After rebuilding it, upload to a new version folder and point `VITE_DATA_URL` in `.github/workflows/deploy-pages.yml` there:

```powershell
.\scripts\upload_data.ps1 -Bucket lodes-explorer-data -Version 2026-12-14b
```

## App

```powershell
npm install
npm run dev
```

Live: https://peterincan95.github.io/lodes-explorer/ (deployed from `main` by GitHub Actions).

The look is in `src/config.js` and the copy in `src/strings.js`. On the dev server, the carto-dev-editor toolbar edits both live. A readout at the bottom left shows lines drawn, MB downloaded, and the GPU time of a frame (measured once the map settles).

While the map moves it draws `motionLineShare` of the lines, brightened to match, and the full set once it settles.
