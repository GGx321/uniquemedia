import { useRef } from "react";
import { MAX_TEXTS } from "../../core/limits";
import { m, secondsText } from "../../i18n";
import { fontStyle } from "../text/fonts";
import { isBlank, isWhole, newText, type TextValue } from "../text/textLayer";
import { CrossGlyph, PlusGlyph } from "./glyphs";
import { TextEditor } from "./TextEditor";

/** A caption's stretch, as the list shows it. */
function timeLabel(v: TextValue): string {
  if (isWhole(v)) return m().text.wholeVideo;
  return `${secondsText(v.fromSec)} – ${v.toSec === null ? "" : secondsText(v.toSec)}`.trimEnd();
}

/**
 * The captions' block: one action while there are none, a list once there
 * are. The selected caption is open, the others are one line each.
 */
export function TextBlock({
  texts,
  selectedId,
  maxSize,
  videoSec,
  misfits,
  onChange,
  onSelect,
}: {
  texts: readonly TextValue[];
  selectedId: string | null;
  /** The largest size the open caption can have on the previewed video. */
  maxSize: number;
  /** The previewed video's length, for the stretch a timed caption starts with. */
  videoSec: number | null;
  /** How many files of the list a caption starts too late for. */
  misfits: number;
  onChange: (texts: TextValue[]) => void;
  onSelect: (id: string | null) => void;
}) {
  const t = m().text;
  // The caption just added takes the keyboard; one opened by a press does not.
  const fresh = useRef<string | null>(null);
  const add = (label: string) => (
    <button type="button" className="pick-btn" onClick={() => {
      const next = newText(texts.length);
      fresh.current = next.id;
      onChange([...texts, next]);
      onSelect(next.id);
    }}>
      <PlusGlyph />
      {label}
    </button>
  );
  const remove = (id: string): void => {
    onChange(texts.filter((x) => x.id !== id));
    if (id === selectedId) onSelect(null);
  };

  return (
    <div className="set-box">
      <span className="micro-label">{t.label}</span>
      {texts.length === 0 && add(t.add)}
      {texts.length > 0 && (
        <ul className="text-list">
          {texts.map((x) => (
            <li key={x.id}>
              {x.id === selectedId ? (
                <TextEditor
                  value={x}
                  maxSize={maxSize}
                  videoSec={videoSec}
                  autoFocus={fresh.current === x.id}
                  onChange={(v) => onChange(texts.map((y) => (y.id === v.id ? v : y)))}
                  onRemove={() => remove(x.id)}
                />
              ) : (
                <div className="text-row">
                  <button type="button" className="text-row-main" onClick={() => onSelect(x.id)}>
                    {isBlank(x) ? (
                      <span className="text-row-text is-empty">{t.empty}</span>
                    ) : (
                      <span className="text-row-text" style={fontStyle(x.font)}>{x.text.replace(/\s*\n\s*/g, " ")}</span>
                    )}
                    <span className="text-row-time">{timeLabel(x)}</span>
                  </button>
                  <button type="button" className="file-remove" aria-label={t.remove} onClick={() => remove(x.id)}>
                    <CrossGlyph />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {texts.length > 0 && texts.length < MAX_TEXTS && add(t.addAnother)}
      {misfits > 0 && <p className="warn-line" role="status">{t.misfit(misfits)}</p>}
    </div>
  );
}
