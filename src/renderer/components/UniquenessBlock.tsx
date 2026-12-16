import { m } from "../../i18n";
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
  const t = m().uniq;
  return (
    <div className="set-box">
      <label className="adv-row">
        {t.label}
        <input
          className="switch"
          aria-label={t.label}
          type="checkbox"
          checked={on}
          onChange={(e) => onOn(e.target.checked)}
        />
      </label>
      {on ? (
        <>
          <RangeField label={t.strength} value={strength} min={0.5} max={1.5} step={0.1} onChange={onStrength} />
          <label className="adv-row">
            {t.mirror}
            <input
              className="switch"
              aria-label={t.mirrorAria}
              type="checkbox"
              checked={allowMirror}
              onChange={(e) => onMirror(e.target.checked)}
            />
          </label>
          {showAudio && (
            <label className="adv-row">
              {t.keepAudio}
              <input
                className="switch"
                aria-label={t.keepAudio}
                type="checkbox"
                checked={keepTrendAudio}
                onChange={(e) => onKeepAudio(e.target.checked)}
              />
            </label>
          )}
        </>
      ) : (
        <p className="adv-note">{t.off}</p>
      )}
    </div>
  );
}
