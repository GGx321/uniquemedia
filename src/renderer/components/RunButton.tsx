export function RunButton({
  disabled,
  running,
  onClick,
  onStop,
  label = "Уникализировать",
}: {
  disabled: boolean;
  running: boolean;
  onClick: () => void;
  onStop: () => void;
  /** What Run does, in the words of the mode it starts. */
  label?: string;
}) {
  if (running) {
    return (
      <button className="run-btn stop" onClick={onStop}>
        ⏹ Стоп
      </button>
    );
  }
  return (
    <button className="run-btn" disabled={disabled} onClick={onClick}>
      {label}
    </button>
  );
}
