/**
 * Loads a state's data, built by scripts/prep_data.py: its meta, the block points and as
 * many line chunks as the line budget needs. Lines were shuffled in prep, so the first N
 * are a random sample.
 */

export interface Meta {
  state: string;
  year: number;
  epsg: number;
  /** Quantized 0–65535 values map to x0 + q / 65535 * span, and the same for y. */
  extent: { x0: number; y0: number; x1: number; y1: number; span: number };
  blockCount: number;
  lineCount: number;
  jobCount: number;
  maxCount: number;
  chunkSize: number;
  chunks: { file: string; count: number }[];
  /** Rings of quantized x, y pairs. */
  outline: number[][];
}

export interface Lines {
  /** Home x, home y, work x, work y per line, quantized. */
  ends: Uint16Array;
  /** Workers per line, capped at 255. */
  counts: Uint8Array;
  length: number;
}

/** Per block: quantized x, y, then its worker and resident totals. */
export interface Points {
  positions: Uint16Array;
  people: Float32Array;
  length: number;
}

const BASE = import.meta.env.VITE_DATA_URL ?? "data/";

/** Bytes downloaded so far, for the dev readout. */
export const loaded = { bytes: 0 };

async function fetchBuffer(path: string) {
  const response = await fetch(BASE + path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const buffer = await response.arrayBuffer();
  loaded.bytes += buffer.byteLength;
  return buffer;
}

export async function loadMeta(state: string): Promise<Meta> {
  const response = await fetch(`${BASE}${state}/meta.json`);
  if (!response.ok) throw new Error(`meta.json: ${response.status}`);
  const text = await response.text();
  loaded.bytes += text.length;
  return JSON.parse(text);
}

export async function loadBlocks(state: string) {
  return new Uint16Array(await fetchBuffer(`${state}/blocks.bin`));
}

/** Loads each block's worker and resident totals (Uint32 workers, then residents) as points. */
export async function loadPoints(state: string, blocks: Uint16Array): Promise<Points> {
  const totals = new Uint32Array(await fetchBuffer(`${state}/points.bin`));
  const length = totals.length / 2;
  const people = new Float32Array(length * 2);
  for (let i = 0; i < length; i++) {
    people[i * 2] = totals[i]!;
    people[i * 2 + 1] = totals[length + i]!;
  }
  return { positions: blocks, people, length };
}

/** Loads and unpacks one chunk of lines (three Uint16s a line; see pack_lines in prep). */
export async function loadChunk(state: string, file: string, blocks: Uint16Array): Promise<Lines> {
  const packed = new Uint16Array(await fetchBuffer(`${state}/${file}`));
  const length = packed.length / 3;
  const ends = new Uint16Array(length * 4);
  const counts = new Uint8Array(length);
  for (let i = 0; i < length; i++) {
    const low = packed[i * 3 + 2]!;
    const home = packed[i * 3]! | ((low & 0xf) << 16);
    const work = packed[i * 3 + 1]! | (((low >> 4) & 0xf) << 16);
    ends[i * 4] = blocks[home * 2]!;
    ends[i * 4 + 1] = blocks[home * 2 + 1]!;
    ends[i * 4 + 2] = blocks[work * 2]!;
    ends[i * 4 + 3] = blocks[work * 2 + 1]!;
    counts[i] = low >> 8;
  }
  return { ends, counts, length };
}
