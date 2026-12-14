/**
 * Finds the block point under the pointer, through a grid over the blocks (as in LA Parcels).
 * Points vary in size, so a point is picked when the pointer is on it or within
 * CONFIG.pickRadius of its edge; of those, the one whose centre is nearest wins.
 */
import { CONFIG } from "./config.js";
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
   * `positions` holds each block's quantized x, y; `people(i)` is the count its point is
   * sized by (0 when it isn't drawn), and `largest` the largest such count.
   */
  constructor(
    private positions: Uint16Array,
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

  /** CSS px per quantized unit along x and y, for a map `width` × `height` CSS px. */
  private scale(width: number, height: number) {
    const { camera, fill, toShare } = this.renderer;
    return [
      (fill[0] * camera.zoom * width * toShare[0]) / 65535,
      (fill[1] * camera.zoom * height * toShare[1]) / 65535,
    ] as const;
  }

  /** Where block i sits on the map, in CSS px from its top left. */
  screenOf(i: number, width: number, height: number) {
    const { camera, toShare } = this.renderer;
    const [sx, sy] = this.scale(width, height);
    return {
      x: width / 2 + (this.positions[i * 2]! - (camera.x * 65535) / toShare[0]) * sx,
      y: height / 2 - (this.positions[i * 2 + 1]! - (camera.y * 65535) / toShare[1]) * sy,
    };
  }

  /** The block point under (px, py) on a map `width` × `height` CSS px, or -1. */
  at(px: number, py: number, width: number, height: number) {
    const { camera, toShare } = this.renderer;
    const [sx, sy] = this.scale(width, height);
    const dataX = (camera.x * 65535) / toShare[0] + (px - width / 2) / sx;
    const dataY = (camera.y * 65535) / toShare[1] - (py - height / 2) / sy;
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
          const dx = (this.positions[i * 2]! - dataX) * sx;
          const dy = (this.positions[i * 2 + 1]! - dataY) * sy;
          const distance = Math.hypot(dx, dy);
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
