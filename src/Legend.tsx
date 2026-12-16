/**
 * The legend at the bottom right, for the view that's open. The block colours and sizes are
 * worked out as the map draws them, so they follow the zoom and the settings.
 */
import { useEffect, useState } from "react";
import { CONFIG } from "./config.js";
import type { Renderer, View } from "./renderer";
import { COPY } from "./strings.js";

/** The widest example circle, in CSS px. */
const WIDEST = 34;
/** How many times fewer people each example has than the one before. */
const STEP = 5;

interface BlockLook {
  /** CSS colours from all residents to all workers. */
  colors: string[];
  sizes: { people: number; diameter: number }[];
}

/** The largest of 1, 2, 5, 10, 20… that's no more than `most`. */
function roundDown(most: number) {
  const power = 10 ** Math.floor(Math.log10(Math.max(1, most)));
  return power * (most >= power * 5 ? 5 : most >= power * 2 ? 2 : 1);
}

function blockLook(renderer: Renderer): BlockLook {
  let people = roundDown(renderer.layer?.meta.maxWorkers ?? 1000);
  const widest = Math.min(WIDEST, CONFIG.pointSizeMax * 0.99); // at pointSizeMax, every larger block looks the same
  while (people > 1 && renderer.pointDiameter(people) > widest) people = roundDown(people - 1);
  const values = new Set([people, roundDown(people / STEP), roundDown(people / STEP / STEP)]);
  return {
    colors: [0, 0.25, 0.5, 0.75, 1].map((share) => renderer.pointColor(share)),
    sizes: [...values].reverse().map((n) => ({ people: n, diameter: Math.min(WIDEST, renderer.pointDiameter(n)) })),
  };
}

interface Props {
  view: View;
  renderer: { current: Renderer | null };
  /** Called at each redraw of the map; the legend puts its own update here. */
  onPresent: { current: () => void };
}

export function Legend({ view, renderer, onPresent }: Props) {
  const [look, setLook] = useState<BlockLook | null>(null);

  useEffect(() => {
    if (view !== "points") return;
    let last = "";
    const update = () => {
      if (!renderer.current) return;
      const next = blockLook(renderer.current);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setLook(next);
    };
    update();
    onPresent.current = update;
    return () => {
      onPresent.current = () => {};
    };
  }, [view, renderer, onPresent]);

  const isBlocks = view === "points";
  if (isBlocks && !look) return null;
  const background = isBlocks
    ? `linear-gradient(90deg, ${look!.colors.join(", ")})`
    : `linear-gradient(90deg, ${CONFIG.homeColor}, color-mix(in srgb, ${CONFIG.homeColor} 30%, transparent) 40%, color-mix(in srgb, ${CONFIG.workColor} 30%, transparent) 60%, ${CONFIG.workColor})`;

  return (
    <section className="legend" aria-label={COPY.legend.label}>
      <div className={isBlocks ? "legend-ramp" : "legend-ramp legend-line"} style={{ background }} />
      <div className="legend-ends">
        <span>{COPY.legend.home}</span>
        <span>{COPY.legend.work}</span>
      </div>
      {isBlocks && (
        <>
          <h2>{COPY.legend.people}</h2>
          <ul>
            {look!.sizes.map(({ people, diameter }) => (
              <li key={people}>
                <span className="legend-dot">
                  <span style={{ width: diameter, height: diameter }} />
                </span>
                {people.toLocaleString("en-US")}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
