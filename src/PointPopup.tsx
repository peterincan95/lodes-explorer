import { forwardRef, useEffect, useState } from "react";
import { CONFIG } from "./config.js";
import { loadFips, type Meta, type Points, type Sectors } from "./data";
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

/** A total's line, with its number in `color`. */
function Total({ className, text, count, color }: { className: string; text: string; count: number; color: string }) {
  const [before, after] = text.split("{count}");
  return (
    <p className={className}>
      {before}
      <strong style={{ color }}>{format(count)}</strong>
      {after}
    </p>
  );
}

interface Props {
  /** The clicked block, or null when the popup is closed. */
  block: number | null;
  meta: Meta | null;
  points: Points | null;
  sectors: Sectors | null;
  onClose: () => void;
  /** Lines view: whether the block's commutes are the ones shown, and the button that toggles them. */
  connections: { isShown: boolean; toggle: () => void } | null;
}

/**
 * The clicked block: its FIPS code and county, how many people work and live there, its
 * jobs by sector, and in the lines view a button that shows only its commutes. Always rendered
 * (hidden when closed) so the map can position it by ref as the view moves.
 */
export const PointPopup = forwardRef<HTMLDivElement, Props>(function PointPopup({ block, meta, points, sectors, onClose, connections }, ref) {
  const isOpen = block !== null && meta !== null && points !== null && sectors !== null;
  const state = meta?.state;
  const [code, setCode] = useState<{ state: string; block: number; fips: string } | null>(null);
  useEffect(() => {
    if (block === null || !state) return;
    let isCurrent = true;
    loadFips(state, block).then(
      (fips) => isCurrent && setCode({ state, block, fips }),
      (e) => console.error(e), // the popup goes without
    );
    return () => {
      isCurrent = false;
    };
  }, [state, block]);
  // Its lines keep their height while it loads.
  const fips = code && code.state === state && code.block === block ? code.fips : "";
  const county = meta?.counties[fips.slice(0, 5)] ?? "";
  const list = isOpen ? sectorsOf(sectors, block) : [];
  const title = COPY.popup.block.replace("{fips}", fips).trim();
  const workers = isOpen ? sectors.workers[block]! : 0;
  const residents = isOpen ? points.people[block * 2 + 1]! : 0;

  return (
    <div className={isOpen ? "point-popup shown" : "point-popup"} ref={ref} role="dialog" aria-label={title} aria-hidden={!isOpen}>
      {isOpen && (
        <>
          <div className="popup-head">
            <p className="popup-title">{title}</p>
            <p className="popup-county">{county || "\u00a0"}</p>
            {connections && (
              <button type="button" className="popup-action" aria-pressed={connections.isShown} onClick={connections.toggle}>
                {COPY.popup.showConnections}
              </button>
            )}
            <button type="button" className="popup-close" aria-label={COPY.popup.close} title={COPY.popup.close} onClick={onClose}>
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="10" />
                <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" />
              </svg>
            </button>
          </div>
          <div className="popup-totals">
            <Total
              className="popup-workers"
              text={workers === 1 ? COPY.popup.oneWorksHere : COPY.popup.workHere}
              count={workers}
              color={CONFIG.workColor}
            />
            <Total
              className="popup-residents"
              text={residents === 1 ? COPY.popup.oneLivesHere : COPY.popup.liveHere}
              count={residents}
              color={CONFIG.homeColor}
            />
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
        </>
      )}
    </div>
  );
});
