# LODES Explorer

Commute lines from the Census LODES8 origin-destination data: one line per home block → work block pair, blue at home, fading in the middle, orange at the workplace. Lines add up as light (WebGL2, half-float buffer, tone-mapped), so busy job centres glow.

The map is a globe, seen from straight above with north up (`src/globe.ts`). One state's commutes show at a time (all jobs, 2024, or the newest year a state has: 2016 for Alaska, 2021 for Michigan): picking another from the menu flies there while the last one fades out. Lines lie flat on the surface. Zoomed right out shows the lower 48, and panning stays near them and the open state.

All 50 states and DC are included.

## Data

```powershell
npm run prep -- ca
```

`scripts/prep_data.py` reads `Data/ca_od_main_JT00_2024.csv` (or downloads it), downloads the state's block crosswalk (block internal points) into `Data/downloads/`, and writes `public/data/ca/`:

| File | Contents |
|---|---|
| `meta.json` | bounds, counts, chunk list, county names, cities and towns (TIGER/Line places with 2024 population estimates) |
| `blocks.bin` | Uint16 longitude, latitude per block, quantized over the bounds |
| `fips.bin` | Float64 per block: its 15-digit FIPS code, read one at a time with Range requests, so it's uploaded uncompressed |
| `points.bin` | Uint32 workers, then Uint32 residents, per block, over all pairs (not the sample) |
| `lines-NNN.bin` | 1M lines each, 6 bytes a line: 20-bit home and work block indexes and the worker count |
| `sectors.bin` | Each block's jobs by NAICS sector, from the WAC table: offsets, job counts, sector ids |
| `links.bin` | Every block's lines from the full table, read one block at a time with Range requests, so it's uploaded uncompressed |

The basemap is shared by all states: the US states' outlines, from the shapefiles in `Data/World-Base-Map-Shapefiles/`. Build it once with

```powershell
npm run prep:basemap
```

which writes `public/data/state-outlines.bin` (see `scripts/prep_basemap.py`). It's detailed to about 100 m, and draws each shared border once. The Great Lakes are cut out of the states with Census outlines, which it downloads, so those borders follow the shores.

The map has two views, switched by the toggle at the top left: the lines, or the blocks as points, coloured from `homeColor` to `workColor` by their share of residents and workers, with opacity from the two together. Each view loads its data the first time it's shown. Clicking a block opens a popup of its jobs by sector; in the lines view, its button shows only that block's lines.

Lines are shuffled once (fixed seed) before chunking, so the first N lines are a uniform random sample. The app culls by drawing the first `CONFIG.lineBudget`, and loads only the chunks it needs. Where those would cover more of the view than `CONFIG.coverageMax`, it draws fewer, as covering the view is what takes GPU time. Pairs across a border with a neighbouring state are mixed in, both ways (from the aux OD files of the state and its neighbours, listed in `STATES` in `prep_data.py`); pairs with states further away are left out. Same-block pairs have no line, but count towards the points.

### Detailed state lines

Zoomed in, detailed state lines fade in over the basemap's (`borderDetailFrom` and `borderDetailFull` in `src/config.js`). Build them once, after the basemap, with

```powershell
npm run prep:borders
```

which downloads Census TIGER/Line files (about 300 MB, mostly the water of 383 counties by the sea and the Great Lakes) and writes `public/data/border-tiles.bin` and `border-tiles.json`: 1 degree tiles that the app fetches with Range requests as the view nears them. Borders come from the state file and shores from the county water files, as `scripts/prep_borders.py` explains. The Census server refuses two of the 2025 files, so those counties use 2024's.

### Oceans and lakes

```powershell
npm run prep:water
```

Run it after the borders. It writes `water.bin` (the whole globe, its shores cut from the same states as the basemap's outlines) and `water-tiles.bin` with `water-tiles.json` (1 degree tiles with TIGER's shores, which take over where the detailed state lines do). It downloads the water of about 550 more counties, those with a lake on the map. Add `globe` or `tiles` to build only one. The app fills them in `waterColor` over the land's `background` (`src/water.ts`). Dry and intermittent lakes are left out.

### Relief and highways

```powershell
npm run prep:relief
npm run prep:highways
```

The first cuts Natural Earth's shaded relief (`Data/SR_HR_UD/`, about 1.2 km a pixel) into `relief-us.webp`, `relief-ak.webp` and `relief-hi.webp`, with everything outside the states set to level ground, and their areas into `relief.json`. The app downloads each image when the view is first over it, and draws level ground as the background, lit slopes lighter and shaded ones darker (`relief*` in `src/config.js`), fading it out zoomed in.

The second writes `highways.bin`: Natural Earth's expressways and other highways, grouped by scale rank. Each rank comes in at the view where the city labels of that rank do (`maxRank` and `maxView` in `CONFIG.cityLabels`).

### Legend

The legend at the bottom right follows the view: the line colours in Connections, and the block colours and three example sizes in Blocks (`src/Legend.tsx`). The colours are fixed (`legendHome`, `legendMiddle` and `legendWork` in `src/config.js`), while the sizes are worked out as the shader draws them (`Renderer.pointDiameter`), so they follow the zoom.

### City labels

City labels come from Natural Earth's populated places (`Populated-Places-Beta2` in `Data/World-Base-Map-Shapefiles/`). Build them once with

```powershell
npm run prep:cities
```

which writes `public/data/cities.json` (see `scripts/prep_cities.py`), shared by all states. The scale rank sorts them into four classes, each with its own style and the zoom it comes in at (`cityLabels` in `src/config.js`). The `places` in each `meta.json`, from the Census, are no longer used.

### Employer labels

Italic labels name the likely employer at the biggest workplaces. They are educated guesses, not data: LODES doesn't name employers.

1. `python -P -u scripts/employer_sites.py <state>` groups the biggest workplace blocks into sites (blocks within 300 m where the same sector has at least 70% of the jobs), keeps one for every 4,000 employers in the state, and profiles each from the WAC tables: sector mix, public share, share at 500+ employee firms, pay. It writes `analysis/<state>_employer_sites.csv`. The first five states used every site of 2,000+ jobs instead (add `2000` to the command), so they're denser.
2. The guesses go in `analysis/guesses/<state>.txt`, one line per site in rank order: `rank|guess 1|guess 2|confidence|note`, with confidence high, medium, low or mixed (no single employer). They were made from each site's profile and location only.
3. `python -P scripts/employer_guesses.py <state>` joins them to the profiles: `analysis/<state>_employer_guesses.csv`, and a readable list in `<state>_employer_guesses.md`. (Washington's guesses predate this step and live only in its CSV.) The 46 places added later have 1,103 sites: 793 high or medium, so labelled, and 310 low or mixed.
4. `python -P scripts/employer_labels.py <state>` adds the high and medium confidence guesses to `meta.json` as `employers`. Run it again after `prep_data.py`, which rewrites `meta.json`.

The labels are drawn after the city labels, which keep their place where they overlap, and come in by jobs as you zoom (`employerLabelMinJobs`, `employerLabelZoomPower`). Each label sits beside its workplace, on the first free side of right, left, below and above. Military bases aren't in LODES, so none appear. Some sites are payroll, staffing or home care offices that report workers who work elsewhere; those are kept low confidence and unlabelled, except the two Burbank film payroll companies.

Python needs `numpy`, `pyarrow`, `pyproj`, `pyshp` and `shapely`.

The live site loads the data from Cloudflare R2 (bucket `lodes-explorer-data`, at `lodes-explorer-data.peteratwoodmaps.com`). After rebuilding it, upload to a new version folder and point `VITE_DATA_URL` in `.github/workflows/deploy-pages.yml` there:

```powershell
.\scripts\upload_data.ps1 -Bucket lodes-explorer-data -Version 2026-12-15c
```

It uploads only the line chunks the app opens, the first per state. `-State ny,nj` uploads just those folders, so several copies can run at once.

## App

```powershell
npm install
npm run dev
```

Live: https://peterincan95.github.io/lodes-explorer/ (deployed from `main` by GitHub Actions).

The look is in `src/config.js` and the copy in `src/strings.js`. On the dev server, the carto-dev-editor toolbar edits both live. A readout at the bottom left shows lines drawn, MB downloaded, and the GPU time of a frame (measured once the map settles).

While the map moves it draws `motionLineShare` of the lines, brightened to match, and the full set once it settles.
