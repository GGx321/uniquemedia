import { EXPORT_FORMATS, type ExportFormat } from "../../core/types";
import { m } from "../../i18n";

export function FormatSelect({
  value,
  onChange,
}: {
  value: ExportFormat;
  onChange: (f: ExportFormat) => void;
}) {
  return (
    <label className="field">
      <span className="micro-label">{m().format.label}</span>
      <span className="select-wrap">
        <select
          className="input"
          value={value}
          onChange={(e) => onChange(e.target.value as ExportFormat)}
        >
          {EXPORT_FORMATS.map((f) => (
            <option key={f} value={f}>{m().format[f]}</option>
          ))}
        </select>
      </span>
    </label>
  );
}
