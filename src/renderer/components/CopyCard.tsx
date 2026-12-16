import type { UiCopy } from "../types";
import { m } from "../../i18n";
import { shortName } from "../util";

export function CopyCard({
  copy,
  onOpen,
  onReveal,
}: {
  copy: UiCopy;
  onOpen: (index: number) => void;
  onReveal: (index: number) => void;
}) {
  const t = m().copy;
  const passed = copy.verify?.passed;
  // A done file with nothing measured is one of a metadata batch: its picture
  // is the source's on purpose, so there is no distance to report — only that
  // it was written.
  const badge =
    copy.status === "error"
      ? { text: t.error, cls: "err" }
      : passed
      ? { text: t.unique, cls: "ok" }
      : copy.verify
      ? { text: t.weak, cls: "warn" }
      : copy.status === "done"
      ? { text: t.done, cls: "ok" }
      : copy.status === "pending"
      ? { text: t.pending, cls: "pending" }
      : { text: "…", cls: "pending" };

  const rendering = copy.status === "rendering";
  const pending = copy.status === "pending";
  const failed = copy.status === "error";
  const pct = Math.round((copy.fraction ?? 0) * 100);

  return (
    <div
      className={`copy-card${pending ? " is-pending" : ""}${failed ? " is-error" : ""}`}
      // A whole metadata batch is queued at once: the cards fall in one after
      // another rather than as one block. Capped, so a long batch is not kept waiting.
      style={pending ? { animationDelay: `${Math.min(copy.index, 16) * 22}ms` } : undefined}
    >
      <div
        className={`copy-thumb-frame${rendering ? " is-rendering" : ""}${pending ? " is-pending" : ""}${failed ? " is-error" : ""}`}
      >
        {copy.thumb ? (
          <img src={copy.thumb} alt="" className="copy-thumb" />
        ) : (
          <div className="copy-thumb placeholder" />
        )}
        {failed ? (
          <span className="copy-thumb-mark" aria-hidden>
            <AlertGlyph />
          </span>
        ) : !pending ? (
          // Nothing to play before the file exists, or when it never will.
          <span className="copy-thumb-play" aria-hidden>
            <PlayGlyph />
          </span>
        ) : null}
      </div>

      <div className="copy-body">
        {copy.file ? (
          <>
            <span className="copy-name">{copy.file}</span>
            <span className="copy-source" title={copy.name}>{t.from(shortName(copy.name))}</span>
          </>
        ) : (
          <span className="copy-name" title={copy.name}>{shortName(copy.name)}</span>
        )}

        {rendering ? (
          <div className="copy-progress">
            <div className="bar">
              <div className="bar-fill" style={{ width: `${pct}%` }} />
            </div>
            <span className="copy-pct">{pct}%</span>
          </div>
        ) : (
          <div className="copy-status">
            <span className={`badge ${badge.cls}`}>{badge.text}</span>
            {copy.verify && (
              <span className="copy-distance" title={t.distanceTitle}>
                Δ{copy.verify.minDistance}
              </span>
            )}
          </div>
        )}

        {/* One line however long the reason; the whole of it on hover. */}
        {failed && copy.error && (
          <span className="copy-error" title={copy.error}>
            {copy.error}
          </span>
        )}

        {copy.status === "done" && (
          <div className="copy-actions">
            <button className="ghost-btn" onClick={() => onOpen(copy.index)}>
              <PlayGlyph />
              {t.open}
            </button>
            <button className="ghost-btn" onClick={() => onReveal(copy.index)}>
              <FolderGlyph />
              {t.reveal}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PlayGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M8 5.5v13a1 1 0 0 0 1.54.84l10-6.5a1 1 0 0 0 0-1.68l-10-6.5A1 1 0 0 0 8 5.5Z" />
    </svg>
  );
}

/** A circled exclamation, drawn at the play glyph's weight. */
function AlertGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 7.8v5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="12" cy="16.2" r="1.1" fill="currentColor" />
    </svg>
  );
}

function FolderGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M3 7a2 2 0 0 1 2-2h4l2 2.2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
    </svg>
  );
}
