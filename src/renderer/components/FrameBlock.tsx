import { SecondsField } from "./SecondsField";
import { MAX_FRAME_DELAY_SEC } from "../../core/limits";
import { plural } from "../util";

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
  return (
    <div className="set-box">
      <label className="adv-row">
        В рамке
        <input
          className="switch"
          aria-label="В рамке"
          type="checkbox"
          checked={frame}
          onChange={(e) => onFrame(e.target.checked)}
        />
      </label>
      {frame && (
        <div className="adv-row adv-row-static">
          <span className="adv-label-stack">
            Видео появится через
            <span className="adv-hint">до этого виден только фон, звук уже идёт</span>
          </span>
          <SecondsField label="Видео появится через" value={delaySec} max={MAX_FRAME_DELAY_SEC} onChange={onDelay} />
        </div>
      )}
      {frame && misfits > 0 && (
        <p className="warn-line" role="status">
          Видео не успеет появиться в {misfits} {plural(misfits, "файле", "файлах", "файлах")}: {misfits === 1 ? "он будет пропущен" : "они будут пропущены"}.
        </p>
      )}
    </div>
  );
}
