/**
 * Finds the block point under the pointer, through a grid over the blocks (as in LA Parcels).
 * Points vary in size, so a point is picked when the pointer is on it or within
 * CONFIG.pickRadius of its edge; of those, the one whose centre is nearest wins.
 */
import { CONFIG } from "./config.js";
import { focalLength, project, unproject, type Bounds } from "./globe";
import type { Renderer } from "./renderer";

// The grid splits the 0–65535 coordinates into 512 × 512 cells.
const SHIFT = 7;
const SIDE = 65536 >> SHIFT;
/** Past this many cells, the view is too far out to tell points apart. */
const MAX_CELLS = 400;

export class Picker {
  /** Block indexes grouped by cell; cell c's blocks are order[start[c]] to order[start[c + 1]]. */
  private start = new Uint32Array(SIDE * SIDE + 1);
  private order: Uint32Array;

  /**
   * `positions` holds each block's longitude, latitude, quantized over `bounds`; `people(i)` is the count its point is
   * sized by (0 when it isn't drawn), and `largest` the largest such count.
   */
  constructor(
    private positions: Uint16Array,
    private bounds: Bounds,
    private renderer: Renderer,
    private people: (i: number) => number,
    private largest: () => number,
  ) {
    const n = positions.length / 2;
    const cellOf = (i: number) => (positions[i * 2 + 1]! >> SHIFT) * SIDE + (positions[i * 2]! >> SHIFT);
    for (let i = 0; i < n; i++) this.start[cellOf(i) + 1]! += 1;
    for (let c = 0; c < SIDE * SIDE; c++) this.start[c + 1]! += this.start[c]!;
    const next = this.start.slice(0, SIDE * SIDE);
    this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.order[next[cellOf(i)]!++] = i;
  }

  /** Where block i sits on the map, in CSS px from its top left (far off it, when on the globe's far side). */
  screenOf(i: number, width: number, height: number) {
    const { west, south, lonSpan, latSpan } = this.bounds;
    const lon = west + (this.positions[i * 2]! / 65535) * lonSpan;
    const lat = south + (this.positions[i * 2 + 1]! / 65535) * latSpan;
    const [x, y] = project(this.renderer.camera, { width, height }, lon, lat) ?? [-1e6, -1e6];
    return { x, y };
  }

  /** The block point under (px, py) on a map `width` × `height` CSS px, or -1. */
  at(px: number, py: number, width: number, height: number) {
    const { camera } = this.renderer;
    const { west, south, lonSpan, latSpan } = this.bounds;
    const [lon, lat] = unproject(camera, { width, height }, px, py);
    // Where the pointer is in quantized units, and about how many CSS px each covers there.
    const dataX = ((lon - west) / lonSpan) * 65535;
    const dataY = ((lat - south) / latSpan) * 65535;
    const pxPerDegree = (focalLength(height) / camera.altitude) * (Math.PI / 180);
    const sx = (pxPerDegree * Math.cos((lat * Math.PI) / 180) * lonSpan) / 65535;
    const sy = (pxPerDegree * latSpan) / 65535;
    const reach = CONFIG.pickRadius + this.renderer.pointDiameter(this.largest()) / 2;
    const cell = (v: number) => Math.min(SIDE - 1, Math.max(0, Math.floor(v) >> SHIFT));
    const x0 = cell(dataX - reach / sx), x1 = cell(dataX + reach / sx);
    const y0 = cell(dataY - reach / sy), y1 = cell(dataY + reach / sy);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELLS) return -1;

    let best = -1;
    let bestDistance = Infinity;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const c = cy * SIDE + cx;
        for (let k = this.start[c]!; k < this.start[c + 1]!; k++) {
          const i = this.order[k]!;
          const at = this.screenOf(i, width, height);
          const distance = Math.hypot(at.x - px, at.y - py);
          if (distance >= bestDistance || distance > reach) continue;
          const size = this.renderer.pointDiameter(this.people(i));
          if (size === 0 || distance > size / 2 + CONFIG.pickRadius) continue;
          bestDistance = distance;
          best = i;
        }
      }
    }
    return best;
  }
}
