import { useState, type DragEvent } from "react";
import { api } from "../api";
import { m } from "../../i18n";
import { basename, splitName } from "../util";
import { CrossGlyph, PlusGlyph, UploadGlyph } from "./glyphs";

/** From this many files on, the list keeps a few rows on screen however
 *  little room the column has left (`.file-batch.is-long`); below it, the list
 *  is only as tall as its rows. */
const LONG_LIST = 4;

/** Every dropped file's path, in the order they came; a file the host cannot
 *  name (not one from disk) is skipped rather than added as an empty row. */
function droppedPaths(files: FileList): string[] {
  const out: string[] = [];
  for (const f of Array.from(files)) {
    const path = api.getDroppedPath(f);
    if (path) out.push(path);
  }
  return out;
}

/** What the main mode knows about one file beyond its name. The metadata
 *  mode passes none. */
export interface FileMark {
  /** Still being read: no verdict yet. */
  reading?: boolean;
  /** Why the file is not rendered or not as expected, under its name. */
  note?: { text: string; tone: "bad" | "warn" };
  /** The file the live preview plays. */
  preview?: boolean;
}

/**
 * The files of a batch. Empty, it is the uniquifier's dropzone in
 * every line but the hint; with files, a list that scrolls inside its own
 * box, with an add strip under it. The whole box takes drops either way, and
 * a drop appends — the host dedupes. While the batch runs the list is what
 * was sent, so it is read-only: no remove, no clear, no add.
 */
export function BatchFiles({
  files,
  locked,
  onPick,
  onAdd,
  onRemove,
  onClear,
  marks,
}: {
  files: string[];
  /** A batch is running from this list. */
  locked: boolean;
  /** Opens the host's multi-select dialog. */
  onPick: () => void;
  /** Dropped paths, to append. */
  onAdd: (paths: string[]) => void;
  onRemove: (path: string) => void;
  onClear: () => void;
  /** Per file, by path; a file without an entry is plain. */
  marks?: ReadonlyMap<string, FileMark>;
}) {
  // `:hover` does not follow a drag, so the zone's lit state is tracked here.
  const [over, setOver] = useState(false);
  const drop = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault();
      if (!locked) setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      // Moving onto a child fires a leave on the parent; only leaving the box counts.
      const next = e.relatedTarget;
      if (next instanceof Node && e.currentTarget.contains(next)) return;
      setOver(false);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setOver(false);
      if (locked) return;
      const paths = droppedPaths(e.dataTransfer.files);
      if (paths.length > 0) onAdd(paths);
    },
  };

  const t = m().files;
  if (files.length === 0) {
    return (
      <button
        type="button"
        className={`dropzone dropzone-multi${over ? " is-over" : ""}`}
        onClick={onPick}
        {...drop}
      >
        <span className="crop-mark tl" aria-hidden />
        <span className="crop-mark tr" aria-hidden />
        <span className="crop-mark bl" aria-hidden />
        <span className="crop-mark br" aria-hidden />
        <UploadGlyph />
        <span className="dropzone-hint">
          <b>{t.dropBold}</b> {t.dropRest}
        </span>
        <span className="dropzone-sub">{t.dropSub}</span>
      </button>
    );
  }

  const cls = [
    "file-batch",
    over ? "is-over" : "",
    locked ? "is-locked" : "",
    files.length >= LONG_LIST ? "is-long" : "",
  ].filter(Boolean).join(" ");

  return (
    <section className={cls} aria-label={t.label} {...drop}>
      <div className="file-batch-head">
        <span className="micro-label">{t.label}</span>
        <span className="file-batch-count">{files.length}</span>
        <span className="header-spacer" />
        {locked ? (
          <span className="file-batch-state">{t.working}</span>
        ) : (
          <button type="button" className="text-btn" onClick={onClear}>
            {t.clear}
          </button>
        )}
      </div>
      <ul className="file-list">
        {files.map((path, i) => {
          const name = basename(path);
          const { stem, ext } = splitName(name);
          const mark = marks?.get(path);
          return (
            <li key={path} className={`file-row${mark?.note ? ` has-note is-${mark.note.tone}` : ""}`}>
              <span className="file-idx" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
              <span className="file-main">
                <span className="file-name" title={path}>
                  <span className="file-stem">{stem}</span>
                  {ext && <span className="file-ext">{ext}</span>}
                </span>
                {mark?.note && (
                  <span className="file-note" title={mark.note.text}>{mark.note.text}</span>
                )}
              </span>
              {mark?.reading && <span className="file-tag is-reading">{t.reading}</span>}
              {mark?.preview && <span className="file-tag is-preview" title={t.previewTagTitle}>{t.previewTag}</span>}
              {!locked && (
                <button
                  type="button"
                  className="file-remove"
                  aria-label={t.remove(name)}
                  onClick={() => onRemove(path)}
                >
                  <CrossGlyph />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!locked && (
        <button type="button" className="file-add" onClick={onPick}>
          <PlusGlyph />
          {t.addMore}
          <span className="file-add-sub">{t.addMoreSub}</span>
        </button>
      )}
    </section>
  );
}
