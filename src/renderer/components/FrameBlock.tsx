import { SecondsField } from "./SecondsField";
import { MAX_FRAME_DELAY_SEC } from "../../core/limits";
import { m } from "../../i18n";

/** «В рамке» and, once it is on, how long the footage stays hidden under the background. */
export function FrameBlock({
  frame,
  delaySec,
  misfits,
  onFrame,
  onDelay,
}: {
  frame: boolean;
  delaySec: number;
  /** How many files of the list the delay does not fit. */
  misfits: number;
  onFrame: (on: boolean) => void;
  onDelay: (sec: number) => void;
}) {
  const t = m().frame;
  return (
    <div className="set-box">
      <label className="adv-row">
        {t.label}
        <input
          className="switch"
          aria-label={t.label}
          type="checkbox"
          checked={frame}
          onChange={(e) => onFrame(e.target.checked)}
        />
      </label>
      {frame && (
        <div className="adv-row adv-row-static">
          <span className="adv-label-stack">
            {t.delay}
            <span className="adv-hint">{t.delayHint}</span>
          </span>
          <SecondsField label={t.delay} value={delaySec} max={MAX_FRAME_DELAY_SEC} onChange={onDelay} />
        </div>
      )}
      {frame && misfits > 0 && (
        <p className="warn-line" role="status">{t.misfit(misfits)}</p>
      )}
    </div>
  );
}
