import { SecondsField } from "./SecondsField";
import { MAX_FRAME_DELAY_SEC } from "../../core/limits";

/** «В рамке» and, once it is on, how long the background shows alone. */
export function FrameBlock({
  frame,
  delaySec,
  onFrame,
  onDelay,
}: {
  frame: boolean;
  delaySec: number;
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
            <span className="adv-hint">до этого виден только фон</span>
          </span>
          <SecondsField label="Видео появится через" value={delaySec} max={MAX_FRAME_DELAY_SEC} onChange={onDelay} />
        </div>
      )}
    </div>
  );
}
