# LODES Explorer

- Branches: `dev` is the default branch and `main` will be production (GitHub Pages). Never commit straight to `main`. Commit, push and open PRs only when asked. Repo: peterincan95/lodes-explorer (public).
- Follow the release flow in `../nyc-311-calls/docs/building-a-311-app.md` (section 1). Live at https://peterincan95.github.io/lodes-explorer/; data in R2 bucket `lodes-explorer-data` at https://lodes-explorer-data.peteratwoodmaps.com/2026-12/ (upload with `scripts/upload_data.ps1`; new data goes in a new version folder, then update `VITE_DATA_URL` in the workflow).
- Never commit `Data/` (raw LODES files and downloads) or `public/data/` (built data, ~100 MB a state; it lives in R2).
- Copy lives in `src/strings.js` (Lorem ipsum until Peter writes it); the map's look in `src/config.js`, read at draw time so the dev editor can change it live.
- Peter expects Claude to download new states' data itself: `npm run prep -- <state>` fetches the OD file, crosswalk and outline. Add the state's projection to `STATES` in `scripts/prep_data.py` first.
- Report frame times and data size every iteration. Measure with `window.__lodes.measure()` (dev server), which waits on the light buffer. Waiting on the screen, rAF timing and timer queries all include the browser's frame pacing in the Claude browser pane (rAF is capped near 30 fps there), so they hide the map's own cost. Change settings through `window.__lodes.config`: importing `/src/config.js` from the console gets a separate copy.
