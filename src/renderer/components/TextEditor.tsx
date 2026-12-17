import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { MAX_BANNER_START_SEC } from "../../core/limits";
import { m } from "../../i18n";
import { backingColour } from "../text/drawText";
import { fontStyle, TEXT_FONTS } from "../text/fonts";
import {
  isWhole,
  MIN_TEXT_SIZE,
  MIN_TEXT_SPAN_SEC,
  TEXT_COLORS,
  timedStretch,
  withFrom,
  withTo,
  type TextBacking,
  type TextValue,
} from "../text/textLayer";
import { Segmented } from "./AdvancedPanel";
import { CrossGlyph } from "./glyphs";
import { RangeField } from "./RangeField";
import { SecondsField } from "./SecondsField";

const BACKINGS = ["none", "outline", "plate"] as const satisfies readonly TextBacking[];

/** Arrow keys move through a radio group and pick as they go. */
function arrowsOf(e: KeyboardEvent<HTMLElement>): void {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (step === 0) return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
  const at = radios.findIndex((r) => r === document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  const next = radios[(at + step + radios.length) % radios.length];
  next?.focus();
  next?.click();
}

const Check = ({ on }: { on: string }) => (
  <svg className="text-swatch-check" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden style={{ color: on }}>
    <path d="m2.5 6.4 2.3 2.3 4.7-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The caption that is open: its text and everything it looks like. */
export function TextEditor({
  value,
  maxSize,
  videoSec,
  autoFocus,
  onChange,
  onRemove,
}: {
  value: TextValue;
  /** A word that fills the frame cannot grow further; the slider ends there. */
  maxSize: number;
  videoSec: number | null;
  autoFocus: boolean;
  onChange: (v: TextValue) => void;
  onRemove: () => void;
}) {
  const t = m().text;
  const area = useRef<HTMLTextAreaElement | null>(null);
  const backingLabel = useId();
  const set = (patch: Partial<TextValue>) => onChange({ ...value, ...patch });
  const whole = isWhole(value);
  const own = TEXT_COLORS.every((c) => c.hex !== value.color.toLowerCase());

  useEffect(() => {
    if (autoFocus) area.current?.focus();
  }, []);
  // As tall as its text: it grows with every line.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    // The borders are part of the height but not of `scrollHeight`.
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value.text]);

  return (
    <div className="text-edit">
      <div className="text-edit-head">
        <textarea
          ref={area}
          className="input text-area"
          aria-label={t.textAria}
          placeholder={t.placeholder}
          rows={1}
          value={value.text}
          onChange={(e) => set({ text: e.target.value })}
        />
        <button type="button" className="file-remove" aria-label={t.remove} onClick={onRemove}>
          <CrossGlyph />
        </button>
      </div>

      <div className="text-fonts" role="radiogroup" aria-label={t.font} onKeyDown={arrowsOf}>
        {TEXT_FONTS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="radio"
            aria-checked={value.font === f.key}
            tabIndex={value.font === f.key ? 0 : -1}
            className="text-font"
            style={fontStyle(f.key)}
            onClick={() => set({ font: f.key })}
          >
            {f.name}
          </button>
        ))}
      </div>

      <div className="text-colors">
        <div className="text-swatches" role="radiogroup" aria-label={t.colour} onKeyDown={arrowsOf}>
          {TEXT_COLORS.map((c) => {
            const on = c.hex === value.color.toLowerCase();
            return (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={t.colours[c.key]}
                title={t.colours[c.key]}
                tabIndex={on || (own && c.key === "white") ? 0 : -1}
                className={`text-swatch${on ? " is-on" : ""}`}
                style={{ background: c.hex }}
                onClick={() => set({ color: c.hex })}
              >
                {on && <Check on={backingColour(c.hex) === "#000000" ? "#000" : "#fff"} />}
              </button>
            );
          })}
        </div>
        <label className={`text-swatch text-own${own ? " is-on" : ""}`} style={own ? { background: value.color } : undefined} title={t.colourOwn}>
          {own && <Check on={backingColour(value.color) === "#000000" ? "#000" : "#fff"} />}
          <input
            type="color"
            aria-label={t.colourOwn}
            value={value.color}
            onChange={(e) => set({ color: e.target.value.toLowerCase() })}
          />
        </label>
      </div>

      <div className="text-field">
        <span id={backingLabel} className="micro-label">{t.backing}</span>
        <Segmented
          labelId={backingLabel}
          modes={BACKINGS}
          labels={t.backings}
          className="text-backings"
          value={value.backing}
          onChange={(backing) => set({ backing })}
        />
      </div>

      <RangeField
        label={t.size}
        value={Math.min(value.size, maxSize)}
        min={MIN_TEXT_SIZE}
        max={maxSize}
        step={0.01}
        onChange={(size) => set({ size })}
      />

      <label className="adv-row">
        <span className="adv-label-stack">{t.wholeVideo}</span>
        <input
          className="switch"
          aria-label={t.wholeVideo}
          type="checkbox"
          checked={whole}
          onChange={(e) => set(e.target.checked ? { fromSec: 0, toSec: null } : timedStretch(videoSec))}
        />
      </label>
      {!whole && (
        <>
          <div className="adv-row adv-row-static">
            <span className="adv-label">{t.from}</span>
            <SecondsField
              label={t.from}
              value={value.fromSec}
              max={MAX_BANNER_START_SEC - MIN_TEXT_SPAN_SEC}
              onChange={(sec) => onChange(withFrom(value, sec))}
            />
          </div>
          <div className="adv-row adv-row-static">
            <span className="adv-label">{t.to}</span>
            <SecondsField
              label={t.to}
              value={value.toSec ?? value.fromSec + MIN_TEXT_SPAN_SEC}
              min={value.fromSec + MIN_TEXT_SPAN_SEC}
              max={MAX_BANNER_START_SEC}
              onChange={(sec) => onChange(withTo(value, sec))}
            />
          </div>
        </>
      )}
    </div>
  );
}
