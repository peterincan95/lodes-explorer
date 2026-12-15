import { forwardRef } from "react";
import type { Points, Sectors } from "./data";
import { SECTORS } from "./sectors";
import { COPY } from "./strings.js";

const format = (n: number) => n.toLocaleString("en-US");

/** "1 worker" or "1,234 workers", from the strings. */
export function workersText(n: number) {
  if (n === 0) return COPY.popup.noWorkers;
  return n === 1 ? COPY.popup.oneWorker : COPY.popup.workers.replace("{count}", format(n));
}

export function residentsText(n: number) {
  return n === 1 ? COPY.popup.oneResident : COPY.popup.residents.replace("{count}", format(n));
}

/** Block i's sectors with jobs, most jobs first. */
export function sectorsOf(sectors: Sectors, i: number) {
  const list: { sector: number; jobs: number }[] = [];
  for (let k = sectors.offsets[i]!; k < sectors.offsets[i + 1]!; k++) {
    list.push({ sector: sectors.sector[k]!, jobs: sectors.jobs[k]! });
  }
  return list.sort((a, b) => b.jobs - a.jobs);
}

interface Props {
  /** The clicked block, or null when the popup is closed. */
  block: number | null;
  points: Points | null;
  sectors: Sectors | null;
  onClose: () => void;
  /** Lines view: whether the block's commutes are the ones shown, and the button that toggles them. */
  connections: { isShown: boolean; toggle: () => void } | null;
}

/**
 * The clicked block's jobs by sector, as in LA Parcels' parcel popup, and in the lines view
 * a button that shows only its commutes. Always rendered
 * (hidden when closed) so the map can position it by ref as the view moves.
 */
export const PointPopup = forwardRef<HTMLDivElement, Props>(function PointPopup({ block, points, sectors, onClose, connections }, ref) {
  const isOpen = block !== null && points !== null && sectors !== null;
  const list = isOpen ? sectorsOf(sectors, block) : [];
  const top = list[0];
  const title = top ? COPY.sectors[SECTORS[top.sector]!] : COPY.popup.noWorkers;
  const workers = isOpen ? sectors.workers[block]! : 0;
  const residents = isOpen ? points.people[block * 2 + 1]! : 0;

  return (
    <div className={isOpen ? "point-popup shown" : "point-popup"} ref={ref} role="dialog" aria-label={title} aria-hidden={!isOpen}>
      {isOpen && (
        <>
          <div className="popup-head">
            <div>
              <p className="popup-title">{title}</p>
              {top && <p className="popup-subtitle">{workersText(workers)}</p>}
              {residents > 0 && <p className="popup-note">{residentsText(residents)}</p>}
            </div>
            <button type="button" className="popup-close" aria-label={COPY.popup.close} title={COPY.popup.close} onClick={onClose}>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
          {list.length > 0 && (
            <dl className="popup-values">
              {list.map(({ sector, jobs }) => {
                const key = SECTORS[sector]!;
                return (
                  <div key={key}>
                    <dt>{COPY.sectors[key]}</dt>
                    <dd>{format(jobs)}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          {connections && (
            <button type="button" className="popup-action" aria-pressed={connections.isShown} onClick={connections.toggle}>
              {COPY.popup.showConnections}
            </button>
          )}
        </>
      )}
    </div>
  );
});
