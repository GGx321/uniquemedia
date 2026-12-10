import { useState, type DragEvent } from "react";
import { api } from "../api";
import { basename } from "../util";
import { UploadGlyph } from "./DropZone";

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

/** A name split before its extension, so a long one loses the middle of its
 *  stem to the ellipsis and keeps the `.mov` / `.jpg` that tells the kind. */
function splitName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: "" };
}

/**
 * The files of a metadata batch. Empty, it is the uniquifier's dropzone in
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
          <b>Перетащите видео и фото</b> сюда
        </span>
        <span className="dropzone-sub">можно сразу несколько · или нажмите</span>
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
    <section className={cls} aria-label="Файлы" {...drop}>
      <div className="file-batch-head">
        <span className="micro-label">Файлы</span>
        <span className="file-batch-count">{files.length}</span>
        <span className="header-spacer" />
        {locked ? (
          <span className="file-batch-state">в работе</span>
        ) : (
          <button type="button" className="text-btn" onClick={onClear}>
            Очистить
          </button>
        )}
      </div>
      <ul className="file-list">
        {files.map((path, i) => {
          const name = basename(path);
          const { stem, ext } = splitName(name);
          return (
            <li key={path} className="file-row">
              <span className="file-idx" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
              <span className="file-name" title={path}>
                <span className="file-stem">{stem}</span>
                {ext && <span className="file-ext">{ext}</span>}
              </span>
              {!locked && (
                <button
                  type="button"
                  className="file-remove"
                  aria-label={`Убрать ${name}`}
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
          Добавить ещё
          <span className="file-add-sub">или перетащите</span>
        </button>
      )}
    </section>
  );
}

function CrossGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
      <path d="m2 2 6 6M8 2 2 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function PlusGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
      <path d="M5 1.5v7M1.5 5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
