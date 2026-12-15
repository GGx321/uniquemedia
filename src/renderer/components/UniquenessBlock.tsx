import { RangeField } from "./RangeField";

/** The «Уникализация» switch and, while it is on, what shapes the draw. Off,
 *  nothing is drawn, so the controls that only the draw reads go away. */
export function UniquenessBlock({
  on,
  strength,
  allowMirror,
  keepTrendAudio,
  showAudio,
  onOn,
  onStrength,
  onMirror,
  onKeepAudio,
}: {
  on: boolean;
  strength: number;
  allowMirror: boolean;
  keepTrendAudio: boolean;
  /** The list has footage: only a video has a soundtrack to keep. */
  showAudio: boolean;
  onOn: (on: boolean) => void;
  onStrength: (v: number) => void;
  onMirror: (on: boolean) => void;
  onKeepAudio: (on: boolean) => void;
}) {
  return (
    <div className="set-box">
      <label className="adv-row">
        Уникализация
        <input
          className="switch"
          aria-label="Уникализация"
          type="checkbox"
          checked={on}
          onChange={(e) => onOn(e.target.checked)}
        />
      </label>
      {on ? (
        <>
          <RangeField label="Сила изменений" value={strength} min={0.5} max={1.5} step={0.1} onChange={onStrength} />
          <label className="adv-row">
            Зеркальное отражение (отражает текст)
            <input
              className="switch"
              aria-label="Зеркальное отражение"
              type="checkbox"
              checked={allowMirror}
              onChange={(e) => onMirror(e.target.checked)}
            />
          </label>
          {showAudio && (
            <label className="adv-row">
              Сохранить оригинальный звук
              <input
                className="switch"
                aria-label="Сохранить оригинальный звук"
                type="checkbox"
                checked={keepTrendAudio}
                onChange={(e) => onKeepAudio(e.target.checked)}
              />
            </label>
          )}
        </>
      ) : (
        <p className="adv-note">Картинка остаётся как есть: применяются только выбранные эффекты и метаданные.</p>
      )}
    </div>
  );
}
