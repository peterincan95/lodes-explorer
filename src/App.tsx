import { useEffect, useRef, useState } from "react";
import { CONFIG } from "./config.js";
import { NO_GROUP, loaded, loadBlockLines, loadBlocks, loadChunk, loadMeta, loadPoints, loadSectors, type Lines, type Meta, type Points, type Sectors } from "./data";
import { DevStats } from "./DevStats";
import { PanZoom } from "./panZoom";
import { Picker } from "./picker";
import { PointPopup, residentsText, sectorsOf, workersText } from "./PointPopup";
import { Renderer, type FrameStats, type Symbology, type View } from "./renderer";
import { SectorLegend } from "./SectorLegend";
import { SECTORS } from "./sectors";
import { COPY } from "./strings.js";

/** The loaded lines, grown a chunk at a time as the line budget asks for more. */
class LineStore {
  private chunks: Lines[] = [];
  private pending: Promise<void> | null = null;
  constructor(private meta: Meta, private blocks: Uint16Array, private onChange: (lines: Lines) => void) {}

  get length() {
    return this.chunks.reduce((sum, c) => sum + c.length, 0);
  }

  /** Loads chunks until there are at least `budget` lines (or all of them). */
  async ensure(budget: number) {
    while (this.pending) await this.pending;
    const needed = Math.min(this.meta.chunks.length, Math.ceil(budget / this.meta.chunkSize));
    if (needed <= this.chunks.length) return;
    const files = this.meta.chunks.slice(this.chunks.length, needed);
    this.pending = Promise.all(files.map((c) => loadChunk(this.meta.state, c.file, this.blocks))).then((more) => {
      this.chunks.push(...more);
      this.onChange(this.joined());
    });
    await this.pending;
    this.pending = null;
  }

  private joined(): Lines {
    if (this.chunks.length === 1) return this.chunks[0]!;
    const length = this.length;
    const ends = new Uint16Array(length * 4);
    const counts = new Uint8Array(length);
    let at = 0;
    for (const c of this.chunks) {
      ends.set(c.ends, at * 4);
      counts.set(c.counts, at);
      at += c.length;
    }
    return { ends, counts, length };
  }
}

/** The states with data, in menu order (names in strings.js). */
const STATES: StateKey[] = CONFIG.states.filter((s: string): s is StateKey => s in COPY.states);
type StateKey = keyof typeof COPY.states;

/** The state in the URL (?state=tx), or the configured default. */
function initialState(): StateKey {
  const asked = new URLSearchParams(location.search).get("state");
  return STATES.find((s) => s === asked) ?? (CONFIG.state as StateKey);
}

/**
 * Picks the state and shows its map. Each state's map is its own component instance
 * (keyed by state), so switching starts afresh: renderer, camera, data and selection.
 */
export function App() {
  const [state, setState] = useState<StateKey>(initialState);
  useEffect(() => {
    const url = new URL(location.href);
    url.searchParams.set("state", state);
    history.replaceState(null, "", url);
  }, [state]);
  return <StateMap key={state} state={state} onStateChange={setState} />;
}

/** Fills {state} in a string from strings.js with the state's name. */
function withState(text: string, state: StateKey) {
  return text.replace("{state}", COPY.states[state]);
}

function StateMap({ state, onStateChange }: { state: StateKey; onStateChange: (state: StateKey) => void }) {
  const mapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const outlineRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const store = useRef<LineStore | null>(null);
  const [stats, setStats] = useState<FrameStats | null>(null);
  const [loadedLines, setLoadedLines] = useState(0);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState(false);
  const [view, setView] = useState<View>(CONFIG.view === "points" ? "points" : "lines");
  /** What the data needs once meta and blocks are in: lines for the lines view, totals for points. */
  const base = useRef<Promise<{ meta: Meta; blocks: Uint16Array }> | null>(null);
  const pointsLoading = useRef(false);
  const [symbology, setSymbology] = useState<Symbology>("people");
  const [pointData, setPointData] = useState<{ points: Points; sectors: Sectors; picker: Picker } | null>(null);
  /** The clicked block, whose popup lists its jobs by sector. */
  const [selected, setSelected] = useState<number | null>(null);
  /** Lines view: the clicked block, whose lines are the only ones shown. */
  const [focused, setFocused] = useState<number | null>(null);
  const [showLabels, setShowLabels] = useState<boolean>(CONFIG.showLabels);
  /** The latest of these, for the map's own event handlers. */
  const live = useRef({ view, symbology, selected, focused, pointData });
  live.current = { view, symbology, selected, focused, pointData };
  /** Loads the block totals, sectors and picker once; the points view and picking need them. */
  const ensurePointData = useRef(() => {});
  const tooltip = useRef<HTMLDivElement>(null);
  const hoverRing = useRef<HTMLDivElement>(null);
  const selectedRing = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** Redraw the hover tooltip and place the popup; set by the map effect. */
  const interact = useRef({ update: () => {}, place: () => {} });
  const [, setVersion] = useState(0);

  useEffect(() => {
    const r = new Renderer(canvasRef.current!, outlineRef.current!);
    renderer.current = r;
    if (import.meta.env.DEV) r.onStats = (s) => setStats({ ...s });
    const element = mapRef.current!;
    const panZoom = new PanZoom(
      element,
      -1,
      CONFIG.maxZoom,
      (camera) => {
        r.moveCamera(camera);
        // The lines view picks blocks too, so it needs their totals once zoomed in enough.
        if (camera.zoom >= CONFIG.pickMinZoom) ensurePointData.current();
        interact.current.update();
        interact.current.place();
      },
      () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : CONFIG.panMomentum),
    );
    const observer = new ResizeObserver(() => {
      r.resize();
      panZoom.setLayout(element.clientWidth, element.clientHeight, r.fill);
      interact.current.place();
    });
    observer.observe(element);

    // Hovering a block rings it and shows a tooltip. Clicking one opens its popup in the
    // points view, and in the lines view shows only its lines.
    const width = () => element.clientWidth;
    const height = () => element.clientHeight;
    let pointer: { x: number; y: number } | null = null;
    const hide = () => {
      tooltip.current?.classList.remove("shown");
      hoverRing.current?.classList.remove("shown");
    };
    const pick = (x: number, y: number) => {
      const { pointData: data } = live.current;
      if (!data || r.camera.zoom < CONFIG.pickMinZoom) return -1;
      return data.picker.at(x, y, width(), height());
    };
    const ring = (el: HTMLDivElement, i: number) => {
      const { x, y } = live.current.pointData!.picker.screenOf(i, width(), height());
      const dot = r.pointDiameter(sizedBy(i));
      el.style.setProperty("--x", `${x}px`);
      el.style.setProperty("--y", `${y}px`);
      el.style.setProperty("--size", `${dot + 6}px`);
      return { x, y, dot };
    };
    const update = () => {
      const isMoving = element.classList.contains("panning") || element.classList.contains("drifting");
      if (!pointer || isMoving || document.body.dataset.devEditorMode) return hide();
      const i = pick(pointer.x, pointer.y);
      // The clicked block is already marked (and in the points view, its popup says what it is).
      const { view: v, selected: s, focused: f } = live.current;
      if (i < 0 || i === (v === "points" ? s : f)) return hide();
      const { sectors, points } = live.current.pointData!;
      const { x, y, dot } = ring(hoverRing.current!, i);
      const tip = tooltip.current!;
      const label = tip.querySelector(".tooltip-label")!;
      const value = tip.querySelector(".tooltip-value")!;
      const workers = points.people[i * 2]!;
      const residents = points.people[i * 2 + 1]!;
      if (v === "lines") {
        // The block's commuters: those who live there, and those who work there.
        label.textContent = residentsText(residents);
        value.textContent = workersText(workers);
      } else {
        const top = sectorsOf(sectors, i)[0];
        label.textContent = top ? COPY.sectors[SECTORS[top.sector]![0]] : "";
        // A block with no jobs (homes only) shows its residents instead.
        value.textContent = top ? workersText(sectors.workers[i]!) : residentsText(residents);
      }
      tip.style.setProperty("--x", `${x}px`);
      tip.style.setProperty("--y", `${y - dot / 2}px`);
      tip.classList.add("shown");
      hoverRing.current!.classList.add("shown");
    };
    // The popup sits above the clicked point, or below it near the top of the map. The
    // lines view has no popup, just the ring on the block whose lines are shown.
    const place = () => {
      const { selected, focused: f, pointData: data, view: v } = live.current;
      const i = v === "points" ? selected : f;
      const box = popup.current!;
      const marker = selectedRing.current!;
      if (i === null || !data) return marker.classList.remove("shown");
      const { x, y, dot } = ring(marker, i);
      marker.classList.add("shown");
      if (v !== "points") return;
      const isBelow = y - dot / 2 - box.offsetHeight - 14 < 0;
      box.classList.toggle("below", isBelow);
      box.style.setProperty("--x", `${Math.min(width() - box.offsetWidth / 2 - 8, Math.max(box.offsetWidth / 2 + 8, x))}px`);
      box.style.setProperty("--y", `${isBelow ? y + dot / 2 : y - dot / 2}px`);
    };
    interact.current = { update, place };

    // A click is a press and release that barely moves; drags pan instead.
    let pressed: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      pressed = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
    };
    const onUp = (event: PointerEvent) => {
      if (!pressed || document.body.dataset.devEditorMode) return;
      const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
      pressed = null;
      if (moved > 4) return;
      const { left, top } = element.getBoundingClientRect();
      const i = pick(event.clientX - left, event.clientY - top);
      // Clicking empty map closes the popup, or in the lines view shows every line again.
      const choose = live.current.view === "points" ? setSelected : setFocused;
      choose(i < 0 ? null : i);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const { left, top } = element.getBoundingClientRect();
      pointer = { x: event.clientX - left, y: event.clientY - top };
      update();
    };
    const onLeave = () => {
      pointer = null;
      hide();
    };
    element.addEventListener("pointerdown", onDown);
    element.addEventListener("pointerup", onUp);
    element.addEventListener("pointermove", onMove);
    element.addEventListener("pointerleave", onLeave);
    // The popup sits on the map, so its own presses and wheel mustn't pan, zoom or pick.
    const keepToPopup = (event: Event) => event.stopPropagation();
    const popupEvents = ["pointerdown", "pointerup", "pointermove", "wheel"];
    for (const type of popupEvents) popup.current!.addEventListener(type, keepToPopup);

    loaded.bytes = 0; // the readout counts this state's downloads
    base.current = (async () => {
      const m = await loadMeta(state);
      const blocks = await loadBlocks(state);
      r.setMeta(m);
      panZoom.setLayout(element.clientWidth, element.clientHeight, r.fill);
      setMeta(m);
      store.current = new LineStore(m, blocks, (lines) => {
        r.setLines(lines);
        setLoadedLines(lines.length);
      });
      return { meta: m, blocks };
    })();
    base.current.catch((e) => {
      console.error(e);
      setError(true);
    });

    return () => {
      observer.disconnect();
      panZoom.destroy();
      element.removeEventListener("pointerdown", onDown);
      element.removeEventListener("pointerup", onUp);
      element.removeEventListener("pointermove", onMove);
      element.removeEventListener("pointerleave", onLeave);
      for (const type of popupEvents) popup.current?.removeEventListener(type, keepToPopup);
      interact.current = { update: () => {}, place: () => {} };
      r.destroy();
    };
  }, []);

  useEffect(() => {
    document.title = withState(COPY.pageTitle, state);
  }, [state]);

  /** The count block i's point is sized by: residents + workers, or its jobs by sector (0 if not drawn). */
  function sizedBy(i: number) {
    const { symbology: s, pointData: data, view: v } = live.current;
    if (!data) return 0;
    if (v === "points" && s === "sector") return data.sectors.group[i] === NO_GROUP ? 0 : data.sectors.workers[i]!;
    return data.points.people[i * 2]! + data.points.people[i * 2 + 1]!;
  }

  // Symbology, and leaving the points view, redraw the map and close the popup where needed.
  useEffect(() => {
    const r = renderer.current!;
    r.symbology = symbology;
    r.requestRender();
    interact.current.update();
    interact.current.place();
  }, [symbology]);
  useEffect(() => {
    const r = renderer.current!;
    r.showLabels = showLabels;
    r.requestRender();
  }, [showLabels]);
  useEffect(() => {
    if (view !== "points") setSelected(null);
    interact.current.place();
  }, [view]);

  // Lines view: a clicked block's lines replace the sample, fetched from the full table.
  useEffect(() => {
    const r = renderer.current!;
    interact.current.place();
    interact.current.update();
    if (focused === null) return r.setFocus(null);
    let isCurrent = true;
    base.current
      ?.then(({ meta: m, blocks }) => loadBlockLines(m.state, m, blocks, focused))
      .then((lines) => {
        if (isCurrent) r.setFocus(lines);
      })
      .catch((e) => {
        console.error(e);
        setError(true);
      });
    const clearOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && live.current.view === "lines") setFocused(null);
    };
    document.addEventListener("keydown", clearOnEscape);
    return () => {
      isCurrent = false;
      document.removeEventListener("keydown", clearOnEscape);
    };
  }, [focused]);

  // Place the popup once it has its content (and so its size), and close it with Escape.
  useEffect(() => {
    interact.current.place();
    interact.current.update();
    if (selected === null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && live.current.view === "points") setSelected(null);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [selected, pointData]);

  // Each view loads its data the first time it shows: lines a chunk at a time, points at once.
  useEffect(() => {
    const r = renderer.current!;
    r.view = view;
    r.requestRender();
    base.current
      ?.then(async () => {
        if (view === "lines") await store.current?.ensure(CONFIG.lineBudget);
        else ensurePointData.current();
      })
      .catch((e) => {
        console.error(e);
        setError(true);
      });
  }, [view]);

  ensurePointData.current = () => {
    if (pointsLoading.current) return;
    pointsLoading.current = true;
    const r = renderer.current!;
    base.current
      ?.then(async ({ meta: m, blocks }) => {
        const [points, sectors] = await Promise.all([loadPoints(m.state, blocks), loadSectors(m.state, m)]);
        r.setPoints(points);
        r.setSectors(sectors);
        // The largest point each symbology draws, so picking knows how far to look.
        let mostPeople = 0;
        let mostJobs = 0;
        for (let i = 0; i < points.length; i++) {
          mostPeople = Math.max(mostPeople, points.people[i * 2]! + points.people[i * 2 + 1]!);
          if (sectors.group[i] !== NO_GROUP) mostJobs = Math.max(mostJobs, sectors.workers[i]!);
        }
        const bySector = () => live.current.view === "points" && live.current.symbology === "sector";
        const picker = new Picker(blocks, r, sizedBy, () => (bySector() ? mostJobs : mostPeople));
        setPointData({ points, sectors, picker });
      })
      .catch((e) => {
        console.error(e);
        setError(true);
      });
  };

  // The dev editor (dev server only) edits copy and config, then calls refresh.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let unregister: (() => void) | undefined;
    let isCancelled = false;
    // @ts-ignore: a local JS package without types
    import("carto-dev-editor").then(({ editor }) => {
      if (isCancelled) return;
      unregister = editor.register("settings", {
        refresh: () => {
          document.title = withState(COPY.pageTitle, state);
          setVersion((v) => v + 1); // the legend and popup read colours and copy as they render
          if (renderer.current?.view === "lines") store.current?.ensure(CONFIG.lineBudget);
          renderer.current?.resize();
        },
        fields: {
          "CONFIG.state": false,
          "CONFIG.states": false,
          "CONFIG.pointSize": { min: 0.1, max: 10, step: 0.05, unit: "px" },
          "CONFIG.pointSizeFor": { min: 1, max: 5000, step: 1 },
          "CONFIG.pointSizePower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointGrowth": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointSizeMax": { min: 1, max: 100, step: 0.5, unit: "px" },
          "CONFIG.pointOpacity": { min: 0.001, max: 1, step: 0.001 },
          "CONFIG.pointZoomOpacityPower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointExposure": { min: 0.05, max: 10, step: 0.05 },
          "CONFIG.sectorExposure": { min: 0.05, max: 10, step: 0.05 },
          "CONFIG.pickRadius": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.pickMinZoom": { min: 1, max: 200, step: 1 },
          "CONFIG.lineBudget": { min: 50000, max: 17000000, step: 50000 },
          "CONFIG.motionLineShare": { min: 0.05, max: 1, step: 0.05 },
          "CONFIG.settleMs": { min: 0, max: 1000, step: 10, unit: "ms" },
          "CONFIG.homeFadeTo": { min: 0, max: 1, step: 0.01 },
          "CONFIG.workFadeFrom": { min: 0, max: 1, step: 0.01 },
          "CONFIG.midOpacity": { min: 0, max: 1, step: 0.01 },
          "CONFIG.lineWidth": { min: 0.1, max: 4, step: 0.05, unit: "px" },
          "CONFIG.lineOpacity": { min: 0.001, max: 0.5, step: 0.001 },
          "CONFIG.focusLineOpacity": { min: 0.01, max: 1, step: 0.01 },
          "CONFIG.focusExposure": { min: 0.05, max: 20, step: 0.05 },
          "CONFIG.countOpacityPower": { min: 0, max: 2, step: 0.05 },
          "CONFIG.lineOpacityMax": { min: 0.01, max: 1, step: 0.01 },
          "CONFIG.zoomOpacityPower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.lightResolution": { min: 0.25, max: 1, step: 0.05 },
          "CONFIG.lineSoftEdge": { min: 0, max: 2, step: 0.1, unit: "px" },
          "CONFIG.exposure": { min: 0.1, max: 10, step: 0.05 },
          "CONFIG.saturation": { min: 0, max: 2, step: 0.05 },
          "CONFIG.outlineWidth": { min: 0.25, max: 4, step: 0.25, unit: "px" },
          "CONFIG.labelMinShare": { min: 0, max: 1, step: 0.01 },
          "CONFIG.labelZoomPower": { min: 0, max: 3, step: 0.1 },
          "CONFIG.labelHaloWidth": { min: 0, max: 8, step: 0.5, unit: "px" },
          "CONFIG.labelSize": { min: 8, max: 24, step: 1, unit: "px" },
          "CONFIG.labelTracking": { min: 0, max: 0.4, step: 0.01 },
          "CONFIG.labelGap": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.labelWrapChars": { min: 8, max: 40, step: 1 },
          "CONFIG.labelLineHeight": { min: 0.8, max: 1.6, step: 0.05 },
          "CONFIG.employerLabelMinJobs": { min: 0, max: 2000000, step: 10000 },
          "CONFIG.employerLabelZoomPower": { min: 0, max: 3, step: 0.1 },
          "CONFIG.employerLabelScale": { min: 0.5, max: 1.5, step: 0.05 },
          "CONFIG.employerLabelOffset": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.employerLabelHaloWidth": { min: 0, max: 8, step: 0.5, unit: "px" },
          "CONFIG.mapFill": { min: 0.5, max: 1, step: 0.01 },
          "CONFIG.maxZoom": { min: 10, max: 2000, step: 10 },
          "CONFIG.panMomentum": { min: 0, max: 500, step: 10, unit: "ms" },
        },
      });
    });
    return () => {
      isCancelled = true;
      unregister?.();
    };
  }, []);

  // Dev only: once the map settles, time a few frames of the current view for the readout.
  // Also on window.__lodes for measuring from the console.
  const [gpuMs, setGpuMs] = useState<number | null>(null);
  useEffect(() => {
    if (!import.meta.env.DEV || !stats) return;
    // The better of two runs, as the first can catch the GPU still clocking up from idle.
    const id = setTimeout(() => {
      const r = renderer.current;
      setGpuMs(r ? Math.min(r.measure(5), r.measure(5)) : null);
    }, 400);
    return () => clearTimeout(id);
  }, [stats]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as any).__lodes = {
      measure: (frames = 10) => renderer.current?.measure(frames),
      config: CONFIG,
      get renderer() {
        return renderer.current;
      },
    };
  }, []);

  return (
    <main className="app">
      <div ref={mapRef} className="map">
        <canvas ref={canvasRef} className="layer" role="img" aria-label={withState(COPY.mapLabel, state)} />
        <canvas ref={outlineRef} className="layer" aria-hidden="true" />
        <div className="hover-marker" ref={hoverRing} aria-hidden="true" />
        <div className="hover-marker selected" ref={selectedRing} aria-hidden="true" />
        <PointPopup
          ref={popup}
          block={view === "points" ? selected : null}
          points={pointData?.points ?? null}
          sectors={pointData?.sectors ?? null}
          onClose={() => setSelected(null)}
        />
        <div className="tooltip" ref={tooltip} aria-hidden="true">
          <span className="tooltip-label" />
          <span className="tooltip-value" />
        </div>
      </div>
      <div className="map-controls">
        <select
          className="state-select"
          aria-label={COPY.stateLabel}
          value={state}
          onChange={(event) => onStateChange(event.target.value as StateKey)}
        >
          {STATES.map((s) => (
            <option key={s} value={s}>
              {COPY.states[s]}
            </option>
          ))}
        </select>
        <div className="view-toggle" role="group" aria-label={COPY.view.label}>
          {(["lines", "points"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
              {COPY.view[v]}
            </button>
          ))}
        </div>
        <button type="button" className="map-button" aria-pressed={showLabels} onClick={() => setShowLabels((s) => !s)}>
          {COPY.labelsButton}
        </button>
        {view === "lines" && focused !== null && (
          <button type="button" className="map-button" onClick={() => setFocused(null)}>
            {COPY.showAllLines}
          </button>
        )}
        {view === "points" && (
          <button
            type="button"
            className="map-button"
            aria-pressed={symbology === "sector"}
            onClick={() => setSymbology((s) => (s === "sector" ? "people" : "sector"))}
          >
            {COPY.sectorButton}
          </button>
        )}
      </div>
      {view === "points" && symbology === "sector" && <SectorLegend />}
      {error && <p className="error">{COPY.loadError}</p>}
      {import.meta.env.DEV && <DevStats stats={stats} gpuMs={gpuMs} meta={meta} loadedLines={loadedLines} />}
    </main>
  );
}
