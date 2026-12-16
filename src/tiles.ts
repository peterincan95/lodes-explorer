/**
 * Detailed ground that takes over from a rougher copy zoomed in: the state lines, and the water.
 * It comes in tiles a degree on a side, each downloaded the first time the view nears it.
 */
import { CONFIG } from "./config.js";
import { loadTileIndex, loadTiles, type TileFile, type TileIndex } from "./data";
import { altitudeFor, clamp, unproject, type Camera, type Size } from "./globe";

/** Tiles further apart than this many Uint16s in the file are asked for separately. */
const JOIN_GAP = 8000;
/** How far past the view tiles are loaded, as a share of it, so a pan rarely meets a missing one. */
const MARGIN = 0.4;

/** How one file's tiles are laid out. */
export interface TileKind<T> {
  file: TileFile;
  /** Where a tile is in the file, from its entry in the index: its first Uint16, and how many. */
  span: (entry: number[]) => [number, number];
  /** A tile ready to draw, from its part of the file and its south-west corner in degrees. */
  unpack: (packed: Uint16Array, entry: number[], west: number, south: number) => T;
}

export class Tiles<T> {
  private index: TileIndex | null = null;
  private isAsked = false;
  /** Tiles asked for; null until they arrive. */
  private tiles = new Map<string, T | null>();
  /** 0–1: how far the detailed tiles have taken over, beyond what the zoom allows. */
  private ready = 0;
  private steppedAt = 0;

  constructor(private kind: TileKind<T>, private onChange: () => void) {}

  /** 0–1: how much of the detail the zoom calls for. */
  private wanted(camera: Camera) {
    const [far, near] = [altitudeFor(CONFIG.borderDetailFrom), altitudeFor(CONFIG.borderDetailFull)];
    if (!(far > near)) return camera.altitude <= near ? 1 : 0;
    // By the zoom's log, so the change is as steady as the zooming.
    const t = clamp(Math.log(far / camera.altitude) / Math.log(far / near), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /** The tiles with anything in them that a view covers, with `margin` of its size more on every side. */
  private around(camera: Camera, size: Size, margin: number) {
    let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const u of [-margin, 0.5, 1 + margin]) {
      for (const v of [-margin, 0.5, 1 + margin]) {
        const [lon, lat] = unproject(camera, size, u * size.width, v * size.height);
        [west, east] = [Math.min(west, lon), Math.max(east, lon)];
        [south, north] = [Math.min(south, lat), Math.max(north, lat)];
      }
    }
    const keys: string[] = [];
    for (let y = Math.floor(south); y <= north; y++) {
      for (let x = Math.floor(west); x <= east; x++) {
        const key = `${(((x + 180) % 360) + 360) % 360},${y}`;
        if (this.index?.[key]) keys.push(key);
      }
    }
    return keys;
  }

  /** Downloads the tiles the view needs, once it's close enough in to show them. */
  load(camera: Camera, size: Size) {
    // A little before they show, so they're there in time.
    if (camera.altitude > altitudeFor(CONFIG.borderDetailFrom) * 1.3) return;
    if (!this.index) {
      if (this.isAsked) return;
      this.isAsked = true;
      loadTileIndex(this.kind.file).then(
        (index) => {
          this.index = index;
          this.load(camera, size);
          this.onChange();
        },
        (e) => {
          console.error(e); // the rougher copy stays
          this.isAsked = false;
        },
      );
      return;
    }
    const index = this.index;
    const missing = this.around(camera, size, MARGIN).filter((key) => !this.tiles.has(key));
    if (!missing.length) return;
    missing.sort((a, b) => index[a]![0]! - index[b]![0]!);
    // Tiles close together in the file come in one request.
    const runs: string[][] = [];
    let end = -Infinity;
    for (const key of missing) {
      const [start, count] = this.kind.span(index[key]!);
      if (start - end > JOIN_GAP) runs.push([]);
      runs.at(-1)!.push(key);
      end = start + count;
      this.tiles.set(key, null);
    }
    for (const run of runs) this.fetch(run, index);
  }

  private async fetch(keys: string[], index: TileIndex) {
    const { file, span, unpack } = this.kind;
    const [first] = span(index[keys[0]!]!);
    const [lastStart, lastCount] = span(index[keys.at(-1)!]!);
    try {
      const packed = await loadTiles(file, first, lastStart + lastCount);
      for (const key of keys) {
        const entry = index[key]!;
        const [start, count] = span(entry);
        const [column, row] = key.split(",").map(Number) as [number, number];
        this.tiles.set(key, unpack(packed.subarray(start - first, start - first + count), entry, column - 180, row));
      }
      this.onChange();
    } catch (e) {
      console.error(e);
      for (const key of keys) this.tiles.delete(key); // asked for again at the next move
    }
  }

  /**
   * What to draw now: the tiles in view, and how far they've taken over from the rougher
   * copy (0–1). They only do once every tile in view has arrived, over CONFIG.borderFadeMs.
   */
  step(camera: Camera, size: Size): { tiles: T[]; share: number } {
    const now = performance.now();
    const elapsed = Math.min(50, now - this.steppedAt);
    this.steppedAt = now;
    const wanted = this.wanted(camera);
    if (wanted === 0) {
      this.ready = 0;
      return { tiles: [], share: 0 };
    }
    const keys = this.index ? this.around(camera, size, 0) : [];
    const tiles = keys.map((key) => this.tiles.get(key)).filter((tile): tile is NonNullable<typeof tile> => tile != null);
    const target = this.index && tiles.length === keys.length ? 1 : 0;
    if (this.ready !== target) {
      const step = CONFIG.borderFadeMs > 0 ? elapsed / CONFIG.borderFadeMs : 1;
      this.ready = target ? Math.min(1, this.ready + step) : Math.max(0, this.ready - step);
      if (this.ready !== target) this.onChange();
    }
    return { tiles, share: wanted * this.ready };
  }
}
