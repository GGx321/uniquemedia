import { m } from "../../i18n";

export function RunButton({
  disabled,
  running,
  onClick,
  onStop,
  label,
}: {
  disabled: boolean;
  running: boolean;
  onClick: () => void;
  onStop: () => void;
  /** What Run does, in the words of the mode it starts; the uniquifier's by default. */
  label?: string;
}) {
  if (running) {
    return (
      <button className="run-btn stop" onClick={onStop}>
        {m().run.stop}
      </button>
    );
  }
  return (
    <button className="run-btn" disabled={disabled} onClick={onClick}>
      {label ?? m().run.uniquify}
    </button>
  );
}
