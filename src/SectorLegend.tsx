import { CONFIG } from "./config.js";
import { GROUPS } from "./sectors";
import { COPY } from "./strings.js";

/** Bottom right of the map, by sector: each group's colour and name. */
export function SectorLegend() {
  return (
    <section className="sector-legend" aria-label={COPY.legend.title}>
      <h2>{COPY.legend.title}</h2>
      <ul>
        {GROUPS.map((group) => (
          <li key={group}>
            <span className="swatch" style={{ background: CONFIG.sectorColors[group] }} aria-hidden="true" />
            {COPY.sectorGroups[group]}
          </li>
        ))}
      </ul>
    </section>
  );
}
