/**
 * Loads a state's data, built by scripts/prep_data.py: its meta, the block points and as
 * many line chunks as the line budget needs. Lines were shuffled in prep, so the first N
 * are a random sample. Also loads the state lines, which all states share.
 */
import type { Bounds } from "./globe";


export interface Meta {
  state: string;
  year: number;
  /** What the quantized positions below, and in blocks.bin, run over. */
  bounds: Bounds;
  /** The state alone, without its neighbours' blocks: what the home view shows. */
  homeBounds: Bounds;
  /** County names by 5-digit FIPS code. */
  counties: Record<string, string>;
  blockCount: number;
  /** The state's own blocks come first; the rest are in neighbouring states, and have no point. */
  ownBlockCount: number;
  lineCount: number;
  jobCount: number;
  maxCount: number;
  /** The most workers any one block has. */
  maxWorkers: number;
  /** Entries in sectors.bin. */
  sectorEntries: number;
  chunkSize: number;
  chunks: { file: string; count: number }[];
  /** Likely employers of the biggest workplaces, most jobs first; only where employer_labels.py has run. */
  employers?: Employer[];
}

export interface Lines {
  /** Home longitude, latitude, then work longitude, latitude per line, quantized. */
  ends: Uint16Array;
  /** Workers per line, capped at 255. */
  counts: Uint8Array;
  length: number;
}

/** Per block: quantized longitude, latitude, then its worker and resident totals. */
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

/** Loads the state lines: longitude, latitude pairs in degrees (see prep_basemap.py). */
export async function loadStateLines() {
  return new Float32Array(await fetchBuffer("state-outlines.bin"));
}

/** The files of tiles: the detailed state lines (see prep_borders.py) and water (prep_water.py). */
export type TileFile = "border-tiles" | "water-tiles";

/** Where each tile is in its file, and how big; the numbers depend on the file. */
export type TileIndex = Record<string, number[]>;

export async function loadTileIndex(file: TileFile): Promise<TileIndex> {
  return fetchJson(`${file}.json`);
}

/** Uint16s [first, end) of a file of tiles, with a Range request. */
export async function loadTiles(file: TileFile, first: number, end: number) {
  return new Uint16Array(await fetchRange(`${file}.bin`, first * 2, end * 2));
}

/** Degrees across each cell of water.bin. */
const WATER_CELL = 5;

/** The oceans and lakes of the whole globe: longitude, latitude pairs in degrees, and triangles of them (see prep_water.py). */
export async function loadWater() {
  const buffer = await fetchBuffer("water.bin");
  const [cells] = new Uint32Array(buffer, 0, 1) as unknown as [number];
  const heads = new Int32Array(buffer, 4, cells * 4); // west, south, vertices, triangles
  const packed = new Uint16Array(buffer, 4 + heads.byteLength);
  let [vertices, count] = [0, 0];
  for (let c = 0; c < heads.length; c += 4) {
    vertices += heads[c + 2]!;
    count += heads[c + 3]!;
  }
  const places = new Float32Array(vertices * 2);
  const triangles = new Uint32Array(count * 3);
  let [at, place, corner] = [0, 0, 0];
  for (let c = 0; c < heads.length; c += 4) {
    const first = place / 2;
    for (const end = place + heads[c + 2]! * 2; place < end; ) {
      places[place++] = heads[c]! + (packed[at++]! / 65535) * WATER_CELL;
      places[place++] = heads[c + 1]! + (packed[at++]! / 65535) * WATER_CELL;
    }
    for (const end = corner + heads[c + 3]! * 3; corner < end; ) triangles[corner++] = first + packed[at++]!;
  }
  return { places, triangles };
}

/** The relief images' areas as west, north, longitude and latitude spans, in degrees (see prep_relief.py). */
export interface ReliefInfo {
  /** The grey of level ground, 0–255. */
  flat: number;
  images: Record<string, [number, number, number, number]>;
}

export async function loadReliefInfo(): Promise<ReliefInfo> {
  return fetchJson("relief.json");
}

/** One relief image, shrunk if it's wider than `largest` px. */
export async function loadReliefImage(name: string, largest: number) {
  const blob = new Blob([await fetchBuffer(`relief-${name}.webp`)], { type: "image/webp" });
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: "none" });
  return bitmap.width <= largest ? bitmap : createImageBitmap(bitmap, { resizeWidth: largest, resizeQuality: "high" });
}

/** The highways: longitude, latitude pairs in degrees for each scale rank from 0 (see prep_highways.py). */
export async function loadHighways() {
  const buffer = await fetchBuffer("highways.bin");
  const counts = new Uint32Array(buffer, 0, 16);
  let at = counts.byteLength;
  return Array.from(counts, (count) => {
    const vertices = new Float32Array(buffer, at, count * 2);
    at += vertices.byteLength;
    return vertices;
  });
}

/** A city label: name, longitude, latitude, Natural Earth scale rank (0 the most important). */
export type City = [string, number, number, number];

/** Loads every state's city labels, in the order they claim space (see prep_cities.py). */
export async function loadCities(): Promise<Record<string, City[]>> {
  return fetchJson("cities.json");
}

async function fetchJson(path: string) {
  const response = await fetch(`${BASE}${path}`);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  const text = await response.text();
  loaded.bytes += text.length;
  return JSON.parse(text);
}

export async function loadMeta(state: string): Promise<Meta> {
  return fetchJson(`${state}/meta.json`);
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

/** Each block's jobs by NAICS sector, from the WAC table. */
export interface Sectors {
  /** Block i's entries are offsets[i] to offsets[i + 1] in `jobs` and `sector`. */
  offsets: Uint32Array;
  jobs: Uint32Array;
  /** 0–19, CNS01–CNS20 (see sectors.ts). */
  sector: Uint8Array;
  /** Per block: all its jobs. */
  workers: Float32Array;
}

/** Loads the sparse sector table (see write_sectors in prep) and totals each block's jobs. */
export async function loadSectors(state: string, meta: Meta): Promise<Sectors> {
  const buffer = await fetchBuffer(`${state}/sectors.bin`);
  const n = meta.blockCount;
  const m = meta.sectorEntries;
  const offsets = new Uint32Array(buffer, 0, n + 1);
  const jobs = new Uint32Array(buffer, (n + 1) * 4, m);
  const sector = new Uint8Array(buffer, (n + 1 + m) * 4, m);
  const workers = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let total = 0;
    for (let k = offsets[i]!; k < offsets[i + 1]!; k++) total += jobs[k]!;
    workers[i] = total;
  }
  return { offsets, jobs, sector, workers };
}

/** A likely employer at a big workplace: name, quantized longitude, latitude, jobs there (from employer_labels.py). */
export type Employer = [string, number, number, number];

/** Fetches bytes [start, end) of a file, refusing a server that sends the whole file instead. */
async function fetchRange(path: string, start: number, end: number) {
  const response = await fetch(BASE + path, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new Error(`${path}: expected a range, got ${response.status}`);
  }
  const buffer = await response.arrayBuffer();
  loaded.bytes += buffer.byteLength;
  return buffer;
}

/** A block's 15-digit FIPS code, with a small Range request. */
export async function loadFips(state: string, block: number) {
  const [code] = new Float64Array(await fetchRange(`${state}/fips.bin`, block * 8, block * 8 + 8));
  return String(code).padStart(15, "0");
}

/** A block's lines from links.bin, and how many of them it is the home end of. */
export interface BlockLines extends Lines {
  block: number;
  /** Lines where the block is the home end; the rest are where it's the workplace. */
  homeCount: number;
}

/**
 * Every line that starts or ends at `block`, from the full table (not the sample), with
 * two small Range requests: its offsets, then its entries (see write_links in prep).
 */
export async function loadBlockLines(state: string, meta: Meta, blocks: Uint16Array, block: number): Promise<BlockLines> {
  const path = `${state}/links.bin`;
  const [start, end] = new Uint32Array(await fetchRange(path, block * 4, block * 4 + 8));
  const length = end! - start!;
  const header = (meta.blockCount + 1) * 4;
  const entries = length > 0 ? new Uint32Array(await fetchRange(path, header + start! * 4, header + end! * 4)) : new Uint32Array(0);
  const ends = new Uint16Array(length * 4);
  const counts = new Uint8Array(length);
  let homeCount = 0;
  for (let k = 0; k < length; k++) {
    const entry = entries[k]!;
    const other = entry & 0xfffff;
    const isHome = (entry >>> 20) & 1;
    const [home, work] = isHome ? [block, other] : [other, block];
    homeCount += isHome;
    ends[k * 4] = blocks[home * 2]!;
    ends[k * 4 + 1] = blocks[home * 2 + 1]!;
    ends[k * 4 + 2] = blocks[work * 2]!;
    ends[k * 4 + 3] = blocks[work * 2 + 1]!;
    counts[k] = Math.min(255, entry >>> 21);
  }
  return { ends, counts, length, block, homeCount };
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
