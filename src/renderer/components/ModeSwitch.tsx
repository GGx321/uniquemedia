import { useId } from "react";
import { Segmented } from "./AdvancedPanel";

/** What the app is for right now: many copies of one file, or one copy of
 *  many files with nothing but their metadata changed. */
export const APP_MODES = ["uniq", "meta"] as const;
export type AppMode = (typeof APP_MODES)[number];

const MODE_LABELS: Record<AppMode, string> = {
  uniq: "Уникализация",
  meta: "Метаданные",
};

/**
 * The top of the settings column. The identity row's segmented control at
 * full width — not a second kind of switch — with its label kept for a screen
 * reader only: the two words on the buttons already say what the choice is.
 * Locked while a batch runs, since the panel it would swap in is the one the
 * running batch was started from.
 */
export function ModeSwitch({
  value,
  onChange,
  disabled = false,
}: {
  value: AppMode;
  onChange: (mode: AppMode) => void;
  disabled?: boolean;
}) {
  const labelId = useId();
  return (
    <div className="mode-switch">
      <span id={labelId} className="sr-only">Режим</span>
      <Segmented
        className="seg-block"
        labelId={labelId}
        modes={APP_MODES}
        labels={MODE_LABELS}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}
