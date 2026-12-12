import { useEffect, useRef, useState } from "react";
import { CONFIG } from "./config.js";
import { loadBlocks, loadChunk, loadMeta, type Lines, type Meta } from "./data";
import { DevStats } from "./DevStats";
import { PanZoom } from "./panZoom";
import { Renderer, type FrameStats } from "./renderer";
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

export function App() {
  const mapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const outlineRef = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<Renderer | null>(null);
  const store = useRef<LineStore | null>(null);
  const [stats, setStats] = useState<FrameStats | null>(null);
  const [loadedLines, setLoadedLines] = useState(0);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const r = new Renderer(canvasRef.current!, outlineRef.current!);
    renderer.current = r;
    if (import.meta.env.DEV) r.onStats = (s) => setStats({ ...s });
    const element = mapRef.current!;
    const panZoom = new PanZoom(
      element,
      -1,
      CONFIG.maxZoom,
      (camera) => r.moveCamera(camera),
      () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : CONFIG.panMomentum),
    );
    const observer = new ResizeObserver(() => {
      r.resize();
      panZoom.setLayout(element.clientWidth, element.clientHeight, r.fill);
    });
    observer.observe(element);

    let isCancelled = false;
    (async () => {
      const m = await loadMeta(CONFIG.state);
      const blocks = await loadBlocks(CONFIG.state);
      if (isCancelled) return;
      r.setMeta(m);
      panZoom.setLayout(element.clientWidth, element.clientHeight, r.fill);
      setMeta(m);
      store.current = new LineStore(m, blocks, (lines) => {
        r.setLines(lines);
        setLoadedLines(lines.length);
      });
      await store.current.ensure(CONFIG.lineBudget);
    })().catch((e) => {
      console.error(e);
      setError(true);
    });

    return () => {
      isCancelled = true;
      observer.disconnect();
      panZoom.destroy();
    };
  }, []);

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
          store.current?.ensure(CONFIG.lineBudget);
          renderer.current?.resize();
        },
        fields: {
          "CONFIG.state": false,
          "CONFIG.lineBudget": { min: 50000, max: 17000000, step: 50000 },
          "CONFIG.motionLineShare": { min: 0.05, max: 1, step: 0.05 },
          "CONFIG.settleMs": { min: 0, max: 1000, step: 10, unit: "ms" },
          "CONFIG.homeFadeTo": { min: 0, max: 1, step: 0.01 },
          "CONFIG.workFadeFrom": { min: 0, max: 1, step: 0.01 },
          "CONFIG.midOpacity": { min: 0, max: 1, step: 0.01 },
          "CONFIG.lineWidth": { min: 0.1, max: 4, step: 0.05, unit: "px" },
          "CONFIG.lineOpacity": { min: 0.001, max: 0.5, step: 0.001 },
          "CONFIG.countOpacityPower": { min: 0, max: 2, step: 0.05 },
          "CONFIG.lineOpacityMax": { min: 0.01, max: 1, step: 0.01 },
          "CONFIG.zoomOpacityPower": { min: 0, max: 1, step: 0.05 },
          "CONFIG.lightResolution": { min: 0.25, max: 1, step: 0.05 },
          "CONFIG.lineSoftEdge": { min: 0, max: 2, step: 0.1, unit: "px" },
          "CONFIG.exposure": { min: 0.1, max: 10, step: 0.05 },
          "CONFIG.saturation": { min: 0, max: 2, step: 0.05 },
          "CONFIG.outlineWidth": { min: 0.25, max: 4, step: 0.25, unit: "px" },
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
    const id = setTimeout(() => setGpuMs(renderer.current?.measure(5) ?? null), 400);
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
      <div ref={mapRef} className="map" role="img" aria-label={COPY.mapLabel}>
        <canvas ref={canvasRef} className="layer" />
        <canvas ref={outlineRef} className="layer" />
      </div>
      {error && <p className="error">{COPY.loadError}</p>}
      {import.meta.env.DEV && <DevStats stats={stats} gpuMs={gpuMs} meta={meta} loadedLines={loadedLines} />}
    </main>
  );
}
