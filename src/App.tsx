import { useEffect, useRef, useState } from "react";
import { CONFIG } from "./config.js";
import { loaded, loadBlockLines, loadBlocks, loadChunk, loadCities, loadHighways, loadMeta, loadPoints, loadSectors, loadStateLines, type Lines, type Meta, type Points, type Sectors } from "./data";
import { DevStats } from "./DevStats";
import { PanZoom } from "./panZoom";
import { Picker } from "./picker";
import { PointPopup, residentsText, sectorsOf, workersText } from "./PointPopup";
import { InfoWindow } from "./InfoWindow";
import { Legend } from "./Legend";
import { SettingsMenu } from "./SettingsMenu";
import { Renderer, type FrameStats, type StateLayer, type View } from "./renderer";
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

/** Thrown when another state is picked while one is loading. */
class Superseded extends Error {}

/** CSS px: about five sectors, and part of the next to show there are more to scroll to. */
const SECTOR_LIST_HEIGHT = 172;

/** The states with data, in menu order (names in strings.js). */
const STATES: StateKey[] = CONFIG.states.filter((s: string): s is StateKey => s in COPY.states);
type StateKey = keyof typeof COPY.states;

/** The state in the URL (?state=tx), or the configured default. */
function initialState(): StateKey {
  const asked = new URLSearchParams(location.search).get("state");
  return STATES.find((s) => s === asked) ?? (CONFIG.state as StateKey);
}

/** Fills {state} in a string from strings.js with the state's name. */
function withState(text: string, state: StateKey) {
  return text.replace("{state}", COPY.states[state]);
}

/** The newest year of data, which every state has but CONFIG.olderYears. */
const YEAR = 2024;
const olderYear = (state: StateKey) => (CONFIG.olderYears as Record<string, number>)[state];

/** A state's name, with its year if its data is older than the rest. */
function nameOf(state: StateKey) {
  const year = olderYear(state);
  return year ? withState(COPY.olderState, state).replace("{year}", String(year)) : COPY.states[state];
}

/** A state's data once it's open on the globe. */
interface OpenState {
  meta: Meta;
  blocks: Uint16Array;
  layer: StateLayer;
}

/**
 * One globe, kept for the life of the page. Picking another state flies there while the
 * last one fades out and the new one's data loads and fades in.
 */
export function App() {
  const [state, setState] = useState<StateKey>(initialState);
  const mapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cityLabelsRef = useRef<HTMLCanvasElement>(null);
  const employerLabelsRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const panZoomRef = useRef<PanZoom | null>(null);
  const store = useRef<LineStore | null>(null);
  const [stats, setStats] = useState<FrameStats | null>(null);
  const [loadedLines, setLoadedLines] = useState(0);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState(false);
  const [view, setView] = useState<View>(CONFIG.view === "points" ? "points" : "lines");
  /** The chosen state's data, which the views' own data builds on. Replaced when the state changes. */
  const base = useRef<Promise<OpenState> | null>(null);
  const pointsLoading = useRef(false);
  const [pointData, setPointData] = useState<{ points: Points; sectors: Sectors; picker: Picker } | null>(null);
  /** The clicked block, whose popup lists its jobs by sector. */
  const [selected, setSelected] = useState<number | null>(null);
  /** Lines view: the block whose lines are the only ones shown, from its popup's button. */
  const [focused, setFocused] = useState<number | null>(null);
  const [showPlaceLabels, setShowPlaceLabels] = useState<boolean>(CONFIG.showPlaceLabels);
  const [showEmployerLabels, setShowEmployerLabels] = useState<boolean>(CONFIG.showEmployerLabels);
  /** The latest of these, for the map's own event handlers. */
  const live = useRef({ state, view, selected, focused, pointData });
  live.current = { state, view, selected, focused, pointData };
  /** Loads the block totals, sectors and picker once; the points view and picking need them. */
  const ensurePointData = useRef(() => {});
  const tooltip = useRef<HTMLDivElement>(null);
  const hoverRing = useRef<HTMLDivElement>(null);
  const selectedRing = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  /** Redraw the hover tooltip and place the popup; set by the map effect. */
  const interact = useRef({ update: () => {}, place: () => {} });
  const onPresent = useRef(() => {});
  const [, setVersion] = useState(0);

  useEffect(() => {
    const r = new Renderer(canvasRef.current!, cityLabelsRef.current!, employerLabelsRef.current!);
    renderer.current = r;
    r.onPresent = () => onPresent.current();
    // Dev only, and a few times a second at most, as each one renders the app again.
    let statsTimer = 0;
    if (import.meta.env.DEV) r.onStats = () => (statsTimer ||= window.setTimeout(() => {
      statsTimer = 0;
      setStats({ ...r.stats });
    }, 250));
    const element = mapRef.current!;
    const panZoom = new PanZoom(element, (camera) => {
      r.moveCamera(camera);
      if (!panZoom.isFlying) r.loadGround();
      interact.current.update();
      interact.current.place();
    });
    panZoomRef.current = panZoom;
    // A pause in a drag isn't the end of it, so the map only settles once it's let go.
    panZoom.onHold = (isHeld) => r.setHeld(isHeld);
    // The lines view picks blocks too, so it needs their totals once zoomed in enough. They
    // take a moment to unpack, so that waits until the map is still.
    r.onSettle = () => {
      if (r.canPick) ensurePointData.current();
      r.loadGround();
    };
    const observer = new ResizeObserver(() => {
      r.resize();
      panZoom.setLayout(element.clientWidth, element.clientHeight, r.layer?.home ?? null);
      interact.current.place();
    });
    observer.observe(element);

    // Hovering a block rings it and shows a tooltip. Clicking one opens its popup, whose
    // button in the lines view shows only its lines.
    const width = () => element.clientWidth;
    const height = () => element.clientHeight;
    let pointer: { x: number; y: number } | null = null;
    const hide = () => {
      tooltip.current?.classList.remove("shown");
      hoverRing.current?.classList.remove("shown");
    };
    const pick = (x: number, y: number) => {
      const { pointData: data } = live.current;
      if (!data || !r.canPick) return -1;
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
      // The clicked block is already marked, and its popup says what it is.
      const { view: v, selected: s, focused: f } = live.current;
      if (i < 0 || i === s || (v === "lines" && i === f)) return hide();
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
        label.textContent = top ? COPY.sectors[SECTORS[top.sector]!] : "";
        // A block with no jobs (homes only) shows its residents instead.
        value.textContent = top ? workersText(sectors.workers[i]!) : residentsText(residents);
      }
      tip.style.setProperty("--x", `${x}px`);
      tip.style.setProperty("--y", `${y - dot / 2}px`);
      tip.classList.add("shown");
      hoverRing.current!.classList.add("shown");
    };
    // The popup sits above the clicked point, or below it near the top of the map. With the
    // popup closed, the lines view rings the block whose lines are shown.
    const place = () => {
      const { selected, focused: f, pointData: data, view: v } = live.current;
      const i = selected ?? (v === "lines" ? f : null);
      const box = popup.current!;
      const marker = selectedRing.current!;
      if (i === null || !data) return marker.classList.remove("shown");
      const { x, y, dot } = ring(marker, i);
      marker.classList.add("shown");
      if (selected === null) return;
      // Above unless it doesn't fit there and there's more room below. On a short map the
      // sector list scrolls so the popup fits the roomier side.
      const roomAbove = y - dot / 2 - 14;
      const roomBelow = height() - y - dot / 2 - 14;
      const values = box.querySelector<HTMLElement>(".popup-values");
      if (values) {
        const rest = box.offsetHeight - values.offsetHeight;
        values.style.maxHeight = `${Math.max(64, Math.min(SECTOR_LIST_HEIGHT, Math.max(roomAbove, roomBelow) - 8 - rest))}px`;
      }
      const isBelow = box.offsetHeight > roomAbove && roomBelow > roomAbove;
      box.classList.toggle("below", isBelow);
      box.style.setProperty("--x", `${Math.min(width() - box.offsetWidth / 2 - 8, Math.max(box.offsetWidth / 2 + 8, x))}px`);
      box.style.setProperty("--y", `${isBelow ? y + dot / 2 : y - dot / 2}px`);
    };
    interact.current = { update, place };

    // A click is a press and release that barely moves; drags pan instead.
    let pressed: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      // A press on the popup can drag the map, but isn't a click on what's under it.
      const isOnPopup = popup.current!.contains(event.target as Node);
      pressed = event.button === 0 && !isOnPopup ? { x: event.clientX, y: event.clientY } : null;
    };
    const onUp = (event: PointerEvent) => {
      if (!pressed || document.body.dataset.devEditorMode) return;
      const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
      pressed = null;
      if (moved > 4) return;
      const { left, top } = element.getBoundingClientRect();
      const i = pick(event.clientX - left, event.clientY - top);
      // Clicking empty map closes the popup, and in the lines view shows every line again.
      setSelected(i < 0 ? null : i);
      if (i < 0 && live.current.view === "lines") setFocused(null);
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
    // The popup's text, list and buttons keep their own presses, and its list the wheel. The
    // rest of it drags and zooms the map, so the popup is never in the way.
    const keepToPopup = (event: Event) => {
      const own = event.type === "wheel" ? ".popup-values" : "button, .popup-values, .popup-block";
      if (event.type === "pointermove" || (event.target as Element).closest(own)) event.stopPropagation();
    };
    const popupEvents = ["pointerdown", "pointerup", "pointermove", "wheel"];
    for (const type of popupEvents) popup.current!.addEventListener(type, keepToPopup);

    return () => {
      observer.disconnect();
      clearTimeout(statsTimer);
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

  // Open the chosen state: fly to it (or start there, on the first load) and swap the data over.
  useEffect(() => {
    document.title = COPY.pageTitle;
    const url = new URL(location.href);
    url.searchParams.set("state", state);
    history.replaceState(null, "", url);

    const r = renderer.current!;
    const isFirst = !r.layer;
    let isCurrent = true;
    r.closeStates();
    loaded.bytes = 0; // the readout counts this state's downloads
    store.current = null;
    pointsLoading.current = false;
    const opening = (async () => {
      const blocksLoading = loadBlocks(state);
      blocksLoading.catch(() => {}); // reported below, where it's awaited
      const m = await loadMeta(state);
      if (!isCurrent) throw new Superseded();
      const layer = r.openState(m);
      panZoomRef.current!.open(layer.home, m.homeBounds, isFirst);
      setMeta(m);
      const blocks = await blocksLoading;
      if (!isCurrent) throw new Superseded();
      store.current = new LineStore(m, blocks, (lines) => {
        if (!isCurrent) return;
        r.setLines(layer, lines);
        setLoadedLines(lines.length);
      });
      return { meta: m, blocks, layer };
    })();
    base.current = opening;
    opening.catch(report);
    // The basemap waits for the first state, so it first shows where the camera starts.
    if (isFirst) Promise.all([loadStateLines(), opening]).then(([lines]) => r.setBasemap(lines)).catch(report);
    if (isFirst) opening.then(() => r.loadGround(), () => {});
    if (isFirst) Promise.all([loadHighways(), opening]).then(([ranks]) => r.setHighways(ranks)).catch(report);
    if (isFirst) loadCities().then((cities) => r.setCities(cities)).catch(report);
    return () => {
      isCurrent = false;
    };
  }, [state]);

  /** Shows the load error, unless another state was picked meanwhile. */
  function report(e: unknown) {
    if (e instanceof Superseded) return;
    console.error(e);
    setError(true);
  }

  /** Picks a state, clearing what belonged to the last one. */
  function changeState(next: StateKey) {
    if (next === state) return;
    setState(next);
    setSelected(null);
    setFocused(null);
    setPointData(null);
    setMeta(null);
    setLoadedLines(0);
    setError(false);
  }

  /** Switches views with their buttons, which closes the popup. */
  function changeView(next: View) {
    if (next === view) return;
    setView(next);
    setSelected(null);
  }

  /** The popup's button: shows only the selected block's lines, in the lines view, or every line again. */
  function toggleConnections() {
    setFocused(view === "lines" && focused === selected ? null : selected);
    setView("lines");
  }

  /** The count block i's point is sized by: residents + workers. */
  function sizedBy(i: number) {
    const { pointData: data } = live.current;
    if (!data) return 0;
    return data.points.people[i * 2]! + data.points.people[i * 2 + 1]!;
  }

  useEffect(() => {
    const r = renderer.current!;
    r.showPlaceLabels = showPlaceLabels;
    r.showEmployerLabels = showEmployerLabels;
    r.requestRender();
  }, [showPlaceLabels, showEmployerLabels]);
  useEffect(() => {
    interact.current.place();
  }, [view]);

  // Lines view: a clicked block's lines replace the sample, fetched from the full table.
  useEffect(() => {
    const r = renderer.current!;
    interact.current.place();
    interact.current.update();
    if (focused === null) {
      if (r.layer) r.setFocus(r.layer, null);
      return;
    }
    let isCurrent = true;
    base.current
      ?.then(async ({ meta: m, blocks, layer }) => {
        const lines = await loadBlockLines(m.state, m, blocks, focused);
        if (isCurrent) r.setFocus(layer, lines);
      })
      .catch(report);
    const clearOnEscape = (event: KeyboardEvent) => {
      // Escape closes an open popup first.
      if (event.key === "Escape" && live.current.view === "lines" && live.current.selected === null) setFocused(null);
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
      if (event.key === "Escape") setSelected(null);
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
      .catch(report);
  }, [view, state]);

  ensurePointData.current = () => {
    if (pointsLoading.current) return;
    pointsLoading.current = true;
    const r = renderer.current!;
    const asked = base.current;
    asked
      ?.then(async ({ meta: m, blocks, layer }) => {
        const [points, sectors] = await Promise.all([loadPoints(m.state, blocks), loadSectors(m.state, m)]);
        if (base.current !== asked) return; // another state was picked meanwhile
        r.setPoints(layer, points);
        // The largest point drawn, so picking knows how far to look.
        let mostPeople = 0;
        for (let i = 0; i < points.length; i++) {
          mostPeople = Math.max(mostPeople, points.people[i * 2]! + points.people[i * 2 + 1]!);
        }
        const picker = new Picker(blocks, m.bounds, r, sizedBy, () => mostPeople);
        setPointData({ points, sectors, picker });
      })
      .catch(report);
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
          document.title = COPY.pageTitle;
          setVersion((v) => v + 1); // the legend and popup read colours and copy as they render
          if (renderer.current?.view === "lines") store.current?.ensure(CONFIG.lineBudget);
          const r = renderer.current;
          r?.resize();
          if (r) panZoomRef.current?.setLayout(r.size.width, r.size.height, r.layer?.home ?? null);
        },
        fields: {
          "CONFIG.state": false,
          "CONFIG.states": false,
          "CONFIG.pointSize": { min: 0.1, max: 10, step: 0.05, unit: "px" },
          "CONFIG.pointSizeFor": { min: 1, max: 5000, step: 1 },
          "CONFIG.pointSizePower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointGrowth": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointSmallView": { min: 0, max: 4000, step: 10, unit: "km" },
          "CONFIG.pointSizeMax": { min: 1, max: 100, step: 0.5, unit: "px" },
          "CONFIG.pointOpacity": { min: 0.001, max: 1, step: 0.001 },
          "CONFIG.pointZoomOpacityPower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.pointExposure": { min: 0.05, max: 10, step: 0.05 },
          "CONFIG.pickRadius": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.pickMinZoom": { min: 1, max: 200, step: 1 },
          "CONFIG.lineBudget": { min: 50000, max: 17000000, step: 50000 },
          "CONFIG.motionLineShare": { min: 0.05, max: 1, step: 0.05 },
          "CONFIG.coverageMax": { min: 1000, max: 300000, step: 1000 },
          "CONFIG.coverageBoostFade": { min: 0, max: 2, step: 0.05 },
          "CONFIG.coverageMin": { min: 0, max: 100000, step: 1000 },
          "CONFIG.settleMs": { min: 0, max: 1000, step: 10, unit: "ms" },
          "CONFIG.settleSteps": { min: 1, max: 20, step: 1 },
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
          "CONFIG.lightPixelsMax": { min: 0.2, max: 9, step: 0.1 },
          "CONFIG.motionLightPixelsMax": { min: 0.2, max: 9, step: 0.1 },
          "CONFIG.lineSoftEdge": { min: 0, max: 2, step: 0.1, unit: "px" },
          "CONFIG.exposure": { min: 0.1, max: 10, step: 0.05 },
          "CONFIG.saturation": { min: 0, max: 2, step: 0.05 },
          "CONFIG.stateLineWidth": { min: 0.25, max: 4, step: 0.25, unit: "px" },
          "CONFIG.borderDetailFrom": { min: 10, max: 2000, step: 10, unit: "km" },
          "CONFIG.borderDetailFull": { min: 10, max: 2000, step: 10, unit: "km" },
          "CONFIG.borderFadeMs": { min: 0, max: 2000, step: 50, unit: "ms" },
          "CONFIG.globeFade": { min: 0, max: 1, step: 0.05 },
          "CONFIG.waterFadeMs": { min: 0, max: 3000, step: 50, unit: "ms" },
          "CONFIG.reliefShadow": { min: 0, max: 1, step: 0.05 },
          "CONFIG.reliefHighlight": { min: 0, max: 150, step: 1 },
          "CONFIG.reliefFadeFrom": { min: 10, max: 5000, step: 10, unit: "km" },
          "CONFIG.reliefFadeTo": { min: 10, max: 5000, step: 10, unit: "km" },
          "CONFIG.reliefFadeMs": { min: 0, max: 3000, step: 50, unit: "ms" },
          "CONFIG.highways.metropolis.width": { min: 0.25, max: 6, step: 0.25, unit: "px" },
          "CONFIG.highways.metropolis.brightness": { min: 0, max: 1, step: 0.01 },
          "CONFIG.highways.largeCity.width": { min: 0.25, max: 6, step: 0.25, unit: "px" },
          "CONFIG.highways.largeCity.brightness": { min: 0, max: 1, step: 0.01 },
          "CONFIG.highways.mediumCity.width": { min: 0.25, max: 6, step: 0.25, unit: "px" },
          "CONFIG.highways.mediumCity.brightness": { min: 0, max: 1, step: 0.01 },
          "CONFIG.highways.smallTown.width": { min: 0.25, max: 6, step: 0.25, unit: "px" },
          "CONFIG.highways.smallTown.brightness": { min: 0, max: 1, step: 0.01 },
          "CONFIG.highwayFade": { min: 0.1, max: 1, step: 0.05 },
          "CONFIG.cityLabels.metropolis.maxRank": { min: 0, max: 13, step: 1 },
          "CONFIG.cityLabels.metropolis.maxView": { min: 10, max: 20000, step: 10, unit: "km" },
          "CONFIG.cityLabels.metropolis.size": { min: 8, max: 40, step: 0.5, unit: "px" },
          "CONFIG.cityLabels.metropolis.weight": { min: 100, max: 900, step: 100 },
          "CONFIG.cityLabels.metropolis.tracking": { min: 0, max: 0.5, step: 0.01 },
          "CONFIG.cityLabels.largeCity.maxRank": { min: 0, max: 13, step: 1 },
          "CONFIG.cityLabels.largeCity.maxView": { min: 10, max: 20000, step: 10, unit: "km" },
          "CONFIG.cityLabels.largeCity.size": { min: 8, max: 40, step: 0.5, unit: "px" },
          "CONFIG.cityLabels.largeCity.weight": { min: 100, max: 900, step: 100 },
          "CONFIG.cityLabels.largeCity.tracking": { min: 0, max: 0.5, step: 0.01 },
          "CONFIG.cityLabels.mediumCity.maxRank": { min: 0, max: 13, step: 1 },
          "CONFIG.cityLabels.mediumCity.maxView": { min: 10, max: 20000, step: 10, unit: "km" },
          "CONFIG.cityLabels.mediumCity.size": { min: 8, max: 40, step: 0.5, unit: "px" },
          "CONFIG.cityLabels.mediumCity.weight": { min: 100, max: 900, step: 100 },
          "CONFIG.cityLabels.mediumCity.tracking": { min: 0, max: 0.5, step: 0.01 },
          "CONFIG.cityLabels.smallTown.maxRank": { min: 0, max: 13, step: 1 },
          "CONFIG.cityLabels.smallTown.maxView": { min: 10, max: 20000, step: 10, unit: "km" },
          "CONFIG.cityLabels.smallTown.size": { min: 8, max: 40, step: 0.5, unit: "px" },
          "CONFIG.cityLabels.smallTown.weight": { min: 100, max: 900, step: 100 },
          "CONFIG.cityLabels.smallTown.tracking": { min: 0, max: 0.5, step: 0.01 },
          "CONFIG.labelHaloWidth": { min: 0, max: 8, step: 0.5, unit: "px" },
          "CONFIG.labelShadowBlur": { min: 0, max: 20, step: 0.5, unit: "px" },
          "CONFIG.labelShadowX": { min: -10, max: 10, step: 0.5, unit: "px" },
          "CONFIG.labelShadowY": { min: -10, max: 10, step: 0.5, unit: "px" },
          "CONFIG.labelGap": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.labelWrapChars": { min: 8, max: 40, step: 1 },
          "CONFIG.labelLineHeight": { min: 0.8, max: 1.6, step: 0.05 },
          "CONFIG.employerLabelMinJobs": { min: 0, max: 2000000, step: 10000 },
          "CONFIG.employerLabelZoomPower": { min: 0, max: 3, step: 0.1 },
          "CONFIG.employerLabelSize": { min: 8, max: 24, step: 0.5, unit: "px" },
          "CONFIG.employerLabelWeight": { min: 100, max: 900, step: 50 },
          "CONFIG.employerLabelOffset": { min: 0, max: 30, step: 1, unit: "px" },
          "CONFIG.employerLabelHaloWidth": { min: 0, max: 8, step: 0.5, unit: "px" },
          "CONFIG.employerLabelShadowBlur": { min: 0, max: 20, step: 0.5, unit: "px" },
          "CONFIG.employerLabelShadowX": { min: -10, max: 10, step: 0.5, unit: "px" },
          "CONFIG.employerLabelShadowY": { min: -10, max: 10, step: 0.5, unit: "px" },
          "CONFIG.fieldOfView": { min: 5, max: 90, step: 1, unit: "°" },
          "CONFIG.mapFill": { min: 0.5, max: 1, step: 0.01 },
          "CONFIG.olderYears": false,
          "CONFIG.pickMaxView": { min: 0, max: 100, step: 1, unit: "km" },
          "CONFIG.closestView": { min: 0.1, max: 10, step: 0.1, unit: "km" },
          "CONFIG.maxZoom": { min: 10, max: 2000, step: 10 },
          "CONFIG.panMargin": { min: 0, max: 0.5, step: 0.05 },
          "CONFIG.flightMs": { min: 0, max: 6000, step: 100, unit: "ms" },
          "CONFIG.fadeMs": { min: 0, max: 4000, step: 50, unit: "ms" },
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
    // It holds up the page, so it waits until the pointer has been still for a while too.
    const time = () => {
      const r = renderer.current;
      setGpuMs(r ? Math.min(r.measure(2), r.measure(2)) : null);
    };
    let id = setTimeout(time, 1500);
    const wait = () => {
      clearTimeout(id);
      id = setTimeout(time, 1500);
    };
    const events = ["pointermove", "pointerdown", "wheel"];
    for (const type of events) window.addEventListener(type, wait, { capture: true, passive: true });
    return () => {
      clearTimeout(id);
      for (const type of events) window.removeEventListener(type, wait, { capture: true });
    };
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
        <canvas ref={canvasRef} className="layer" role="img" aria-label={withState(COPY.mapLabel, state).replace("{year}", String(olderYear(state) ?? YEAR))} />
        <canvas ref={cityLabelsRef} className="layer" aria-hidden="true" />
        <canvas ref={employerLabelsRef} className="layer" aria-hidden="true" />
        <div className="hover-marker" ref={hoverRing} aria-hidden="true" />
        <div className="hover-marker selected" ref={selectedRing} aria-hidden="true" />
        <PointPopup
          ref={popup}
          block={selected}
          meta={meta}
          points={pointData?.points ?? null}
          sectors={pointData?.sectors ?? null}
          onClose={() => setSelected(null)}
          connections={{ isShown: view === "lines" && focused !== null && focused === selected, toggle: toggleConnections }}
        />
        <div className="tooltip" ref={tooltip} aria-hidden="true">
          <span className="tooltip-label" />
          <span className="tooltip-value" />
        </div>
      </div>
      <div className="map-controls">
        {/* The select lies unseen over its button, so the menu is the browser's own. */}
        <div className="map-button state-select">
          <span aria-hidden="true">{nameOf(state)}</span>
          <svg viewBox="0 0 12 12" aria-hidden="true">
            <path d="M0.5 3h11L6 9z" />
          </svg>
          <select aria-label={COPY.stateLabel} value={state} onChange={(event) => changeState(event.target.value as StateKey)}>
            {STATES.map((s) => (
              <option key={s} value={s}>
                {nameOf(s)}
              </option>
            ))}
          </select>
        </div>
        {view === "lines" && focused !== null && (
          <button type="button" className="map-button show-all" onClick={() => setFocused(null)}>
            {COPY.showAllLines}
          </button>
        )}
        <div className="view-switch" role="group" aria-label={COPY.view.label}>
          <button type="button" aria-pressed={view === "lines"} onClick={() => changeView("lines")}>
            {COPY.view.lines}
            <svg viewBox="0 0 20 20" aria-hidden="true" className="stroked">
              <path d="M1.75 7.8 9.45 15 13.9 5M9.45 15H18.2" />
            </svg>
          </button>
          <button type="button" aria-pressed={view === "points"} onClick={() => changeView("points")}>
            {COPY.view.points}
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="12.5" cy="6" r="5.5" />
              <circle cx="14" cy="16.5" r="3.5" />
              <circle cx="3.5" cy="12.5" r="2.5" />
            </svg>
          </button>
        </div>
      </div>
      <div className="corner">
        <div className="corner-buttons">
          <InfoWindow />
          <SettingsMenu
            switches={[
              { label: COPY.settings.placeLabels, isOn: showPlaceLabels, onChange: setShowPlaceLabels },
              { label: COPY.settings.employerLabels, isOn: showEmployerLabels, onChange: setShowEmployerLabels },
            ]}
          />
        </div>
        <footer className="credits">
          <p>{COPY.credits.author}</p>
          <p>{COPY.credits.data}</p>
        </footer>
      </div>
      <Legend view={view} renderer={renderer} onPresent={onPresent} />
      {error && <p className="error">{COPY.loadError}</p>}
      {import.meta.env.DEV && <DevStats stats={stats} gpuMs={gpuMs} meta={meta} loadedLines={loadedLines} />}
    </main>
  );
}
