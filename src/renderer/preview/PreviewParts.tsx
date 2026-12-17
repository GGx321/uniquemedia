import { useEffect, useRef, useState } from "react";
import { m } from "../../i18n";
import type { PreviewApi } from "./PreviewPlayer";

export function useBackgrounds(wanted: boolean, api: PreviewApi): string[] | null {
  const [names, setNames] = useState<string[] | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    if (!wanted || names) return;
    let live = true;
    apiRef.current.previewBackgrounds().then(
      (list) => live && setNames(list),
      () => live && setNames([])
    );
    return () => {
      live = false;
    };
  }, [wanted, names]);
  return names;
}

export function Note({ title, text, tone }: { title: string; text: string; tone?: "warn" }) {
  return (
    <div className={`pv-msg${tone === "warn" ? " is-warn" : ""}`} role={tone === "warn" ? "alert" : "status"}>
      <b>{title}</b>
      <span>{text}</span>
    </div>
  );
}

export function Preparing() {
  return (
    <div className="pv-msg" role="status">
      <span className="pv-scan" aria-hidden />
      <b>{m().preview.preparing}</b>
    </div>
  );
}

export const PlayGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M3 1.6v8.8L10.2 6z" fill="currentColor" />
  </svg>
);
export const PauseGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2.8 1.8h2.4v8.4H2.8zM6.8 1.8h2.4v8.4H6.8z" fill="currentColor" />
  </svg>
);
export const SpeakerGlyph = ({ off }: { off: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 5.2h2.2L7 2.8v8.4L4.2 8.8H2z" />
    {off ? <path d="M9.4 5.4l3 3.2M12.4 5.4l-3 3.2" /> : <path d="M9.4 5.2a2.6 2.6 0 0 1 0 3.6M10.9 3.6a5 5 0 0 1 0 6.8" />}
  </svg>
);
