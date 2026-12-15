import { useEffect, useState } from "react";
import { MAX_COPIES } from "../../core/limits";

export function NField({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  return (
    <label className="field">
      <span className="micro-label">Копий с каждого</span>
      <input
        className="input"
        aria-label="копий с каждого"
        type="text"
        inputMode="numeric"
        value={text}
        onChange={(e) => {
          const digits = e.target.value.replace(/[^0-9]/g, "");
          const t = Number(digits) > MAX_COPIES ? String(MAX_COPIES) : digits;
          setText(t);
          if (t !== "") onChange(Math.min(MAX_COPIES, Math.max(1, Number(t))));
        }}
        onBlur={() => {
          if (text === "" || Number(text) < 1) {
            setText("1");
            onChange(1);
          }
        }}
      />
    </label>
  );
}
