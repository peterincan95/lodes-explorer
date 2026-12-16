/** The round settings button at the bottom left, and the menu it opens. */
import { useEffect, useRef, useState } from "react";
import { COPY } from "./strings.js";

interface Props {
  switches: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }[];
}

export function SettingsMenu({ switches }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  // A click elsewhere or Escape closes it. Both listen on the way down, so the map can't
  // swallow the click, and Escape closes the menu alone, not an open popup too.
  useEffect(() => {
    if (!isOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setIsOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside, true);
    document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside, true);
      document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [isOpen]);

  return (
    <div className="settings" ref={root}>
      {isOpen && (
        <div className="settings-menu" id="settings-menu" role="group" aria-label={COPY.settings.button}>
          {switches.map(({ label, isOn, onChange }) => (
            <label key={label} className="settings-row">
              {label}
              <input type="checkbox" role="switch" checked={isOn} onChange={(event) => onChange(event.target.checked)} />
            </label>
          ))}
        </div>
      )}
      <button
        ref={button}
        type="button"
        className="round-button settings-button"
        aria-label={COPY.settings.button}
        title={COPY.settings.button}
        aria-expanded={isOpen}
        aria-controls={isOpen ? "settings-menu" : undefined}
        onClick={() => setIsOpen((open) => !open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94L14.4 2.81c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41L9.25 5.35c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
        </svg>
      </button>
    </div>
  );
}
