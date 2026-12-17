/** A labelled slider shown as a percentage, the register of «Сила изменений». */
export function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  disabled = false,
  valueText,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  /** Replaces the percentage, for a slider that has nothing to act on. */
  valueText?: string;
}) {
  return (
    <label className="field">
      <span className="adv-slider-head">
        <span className="micro-label">{label}</span>
        <span className={`val${valueText ? " is-note" : ""}`}>{valueText ?? `${Math.round(value * 100)}%`}</span>
      </span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ ["--pct" as string]: `${max > min ? ((value - min) / (max - min)) * 100 : 100}%` }}
      />
    </label>
  );
}
