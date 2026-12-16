import { useEffect, useState, type KeyboardEvent } from "react";
import { formatSec, m } from "../../i18n";
import { useLang } from "../lang";
import { parseSec } from "../util";

const STEP = 0.5;
const snap = (n: number, max: number): number => Math.min(max, Math.max(0, Math.round(n * 2) / 2));

/**
 * Seconds, typed with a comma or a dot, or stepped by half a second with the
 * arrows or the two buttons. The text is the user's until the field loses
 * focus: «3,» is allowed on the way to «3,5».
 */
export function SecondsField({
  label,
  value,
  onChange,
  max,
  disabled = false,
}: {
  /** The accessible name; the visible label sits beside the field. */
  label: string;
  value: number;
  onChange: (sec: number) => void;
  /** The most the host takes; the field stops there. */
  max: number;
  disabled?: boolean;
}) {
  const [text, setText] = useState(formatSec(value));
  // A value that changed from outside replaces the text; one the text already
  // says leaves it alone, so typing is not rewritten under the user's hands.
  useEffect(() => {
    setText((t) => (parseSec(t) === value ? t : formatSec(value)));
  }, [value]);
  // The separator is the language's: "1,5" becomes "1.5" when the language
  // changes, though it is the same number. Only a switch rewrites the text.
  const lang = useLang();
  useEffect(() => {
    setText(formatSec(value));
  }, [lang]);

  const step = (dir: 1 | -1) => {
    const next = snap(value + dir * STEP, max);
    setText(formatSec(next));
    onChange(next);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    step(e.key === "ArrowUp" ? 1 : -1);
  };

  return (
    <span className="num-field">
      <button
        type="button"
        className="num-step"
        aria-label={m().secondsField.less(label)}
        disabled={disabled || value <= 0}
        onClick={() => step(-1)}
      >
        <span aria-hidden>−</span>
      </button>
      <input
        className="input num-input"
        aria-label={label}
        type="text"
        inputMode="decimal"
        value={text}
        disabled={disabled}
        onKeyDown={onKey}
        onChange={(e) => {
          const t = e.target.value;
          setText(t);
          const n = parseSec(t);
          if (n !== null) onChange(Math.min(max, n));
        }}
        onBlur={() => {
          const n = parseSec(text);
          const next = n === null ? 0 : Math.min(max, n);
          setText(formatSec(next));
          onChange(next);
        }}
      />
      <button
        type="button"
        className="num-step"
        aria-label={m().secondsField.more(label)}
        disabled={disabled || value >= max}
        onClick={() => step(1)}
      >
        <span aria-hidden>+</span>
      </button>
      <span className="num-unit" aria-hidden>{m().secondsField.unit}</span>
    </span>
  );
}
