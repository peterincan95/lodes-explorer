/** The window about the data, open when the app loads, and the round button that reopens it. */
import { useEffect, useRef } from "react";
import { COPY } from "./strings.js";

export function InfoWindow() {
  const dialog = useRef<HTMLDialogElement>(null);
  const open = () => {
    if (!dialog.current?.open) dialog.current?.showModal();
  };
  useEffect(open, []);

  return (
    <>
      <button type="button" className="round-button info-button" aria-label={COPY.info.button} title={COPY.info.button} onClick={open}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="5.6" r="1.9" />
          <path d="M8.6 9.6h5v8h2.2v2.2H8.4v-2.2h2.4v-5.8H8.6z" />
        </svg>
      </button>
      <dialog
        ref={dialog}
        className="info-window"
        aria-labelledby="info-title"
        // Escape closes this alone, not an open popup behind it too.
        onKeyDown={(event) => event.stopPropagation()}
        // The window's contents fill it, so a click on the dialog itself is one outside it.
        onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
      >
        <div className="info-content">
          <h1 id="info-title">{COPY.info.title}</h1>
          {/* Takes the focus on opening, so no button starts out highlighted and the arrow keys scroll. */}
          <div className="info-scroll" tabIndex={-1} autoFocus>
            <p>{COPY.info.description}</p>
            <h2>{COPY.info.limitsTitle}</h2>
            <ul>
              {COPY.info.limits.map((limit) => (
                <li key={limit}>{limit}</li>
              ))}
            </ul>
          </div>
          <button type="button" className="popup-close" aria-label={COPY.popup.close} title={COPY.popup.close} onClick={() => dialog.current?.close()}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="10" />
              <path d="M6.5 6.5l7 7M13.5 6.5l-7 7" />
            </svg>
          </button>
        </div>
      </dialog>
    </>
  );
}
