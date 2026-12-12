import { loaded, type Meta } from "./data";
import type { FrameStats } from "./renderer";

/**
 * Dev server only: a readout of what the map draws and what it cost. These labels are a
 * developer tool, not app copy.
 */
export function DevStats({ stats, gpuMs, meta, loadedLines }: {
  stats: FrameStats | null;
  /** GPU ms a frame of the current view, measured once the map settles. */
  gpuMs: number | null;
  meta: Meta | null;
  loadedLines: number;
}) {
  const n = (v: number) => v.toLocaleString("en-US");
  return (
    <dl className="dev-stats">
      <dt>lines</dt>
      <dd>{n(stats?.linesDrawn ?? 0)} / {n(loadedLines)} loaded / {n(meta?.lineCount ?? 0)}</dd>
      <dt>points</dt>
      <dd>{n(stats?.pointsDrawn ?? 0)} / {n(meta?.blockCount ?? 0)}</dd>
      <dt>data</dt>
      <dd>{(loaded.bytes / 1e6).toFixed(1)} MB</dd>
      <dt>gpu</dt>
      <dd>{gpuMs == null ? "-" : `${gpuMs.toFixed(1)} ms`}</dd>
      <dt>cpu</dt>
      <dd>{stats ? `${stats.cpuMs.toFixed(2)} ms` : "-"}</dd>
    </dl>
  );
}
