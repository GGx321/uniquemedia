import { useId } from "react";
import { SecondsField } from "./SecondsField";
import { Segmented } from "./AdvancedPanel";
import { MAX_FRAME_DELAY_SEC } from "../../core/limits";
import { FRAME_BACKDROPS, type FrameBackdrop } from "../../core/types";
import { m } from "../../i18n";

/** «В рамке» and, once it is on, what the footage sits on and how long it
 *  stays hidden under it. */
export function FrameBlock({
  frame,
  delaySec,
  misfits,
  backdrop,
  onFrame,
  onDelay,
  onBackdrop,
}: {
  frame: boolean;
  delaySec: number;
  /** How many files of the list the delay does not fit. */
  misfits: number;
  backdrop: FrameBackdrop;
  onFrame: (on: boolean) => void;
  onDelay: (sec: number) => void;
  onBackdrop: (backdrop: FrameBackdrop) => void;
}) {
  const t = m().frame;
  const labelId = useId();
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
        <div className="adv-row adv-row-static frame-bg-row">
          <span className="adv-label">
            <span id={labelId}>{t.background}</span>
          </span>
          {/* Three long names do not fit the panel side by side: a column. */}
          <Segmented
            labelId={labelId}
            modes={FRAME_BACKDROPS}
            labels={t.backdrops}
            value={backdrop}
            onChange={onBackdrop}
            className="seg-stack"
          />
        </div>
      )}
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
