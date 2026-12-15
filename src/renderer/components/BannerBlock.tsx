import type { BannerPick } from "../../../electron/ipc";
import { basename, formatSec, plural, splitName } from "../util";
import { CrossGlyph, PlusGlyph } from "./glyphs";
import { RangeField } from "./RangeField";
import { SecondsField } from "./SecondsField";
import { MAX_BANNER_START_SEC } from "../../core/limits";

/** The banner as the settings hold it: the file the host recognised and what
 *  the user chose about it. */
export interface BannerValue extends BannerPick {
  /** Seconds from the start of the finished copy. */
  atSec: number;
  /** 0..1 */
  volume: number;
  pauseVideo: boolean;
}

export function bannerFrom(pick: BannerPick, previous: BannerValue | null): BannerValue {
  // A banner swapped for another keeps how the user set it up.
  return { ...pick, atSec: previous?.atSec ?? 0, volume: previous?.volume ?? 1, pauseVideo: previous?.pauseVideo ?? false };
}

/**
 * The banner's own block: one action to choose a file while there is none,
 * its few settings once there is. Never folded away: a promo clip is what most
 * batches are for.
 */
export function BannerBlock({
  value,
  misfits,
  onPick,
  onChange,
  onRemove,
}: {
  value: BannerValue | null;
  /** How many files of the list the banner does not fit. */
  misfits: number;
  onPick: () => void;
  onChange: (v: BannerValue) => void;
  onRemove: () => void;
}) {
  if (!value) {
    return (
      <div className="set-box">
        <span className="micro-label">Баннер</span>
        <button type="button" className="banner-pick" onClick={onPick}>
          <PlusGlyph />
          Выбрать баннер
        </button>
        <p className="adv-note">Видео на зелёном фоне или с прозрачностью.</p>
      </div>
    );
  }
  const { stem, ext } = splitName(basename(value.path));
  return (
    <div className="set-box">
      <span className="micro-label">Баннер</span>
      <div className="banner-file">
        <span className="banner-name" title={value.path}>
          <span className="file-stem">{stem}</span>
          {ext && <span className="file-ext">{ext}</span>}
        </span>
        <span className="banner-len">{formatSec(value.durationSec)} с</span>
        <button type="button" className="file-remove banner-remove" aria-label="Убрать баннер" onClick={onRemove}>
          <CrossGlyph />
        </button>
      </div>
      <div className="adv-row adv-row-static">
        <span className="adv-label">Появится через</span>
        <SecondsField label="Появится через" value={value.atSec} max={MAX_BANNER_START_SEC} onChange={(atSec) => onChange({ ...value, atSec })} />
      </div>
      <RangeField
        label="Громкость баннера"
        value={value.volume}
        min={0}
        max={1}
        step={0.05}
        disabled={!value.hasAudio}
        valueText={value.hasAudio ? undefined : "в баннере нет звука"}
        onChange={(volume) => onChange({ ...value, volume })}
      />
      <label className="adv-row">
        <span className="adv-label-stack">
          Пауза видео на время баннера
          <span className="adv-hint">картинка и звук замирают</span>
        </span>
        <input
          className="switch"
          aria-label="Пауза видео на время баннера"
          type="checkbox"
          checked={value.pauseVideo}
          onChange={(e) => onChange({ ...value, pauseVideo: e.target.checked })}
        />
      </label>
      {misfits > 0 && (
        <p className="warn-line" role="status">
          Баннер не поместится в {misfits} {plural(misfits, "файл", "файла", "файлов")}: {misfits === 1 ? "он будет пропущен" : "они будут пропущены"}.
        </p>
      )}
    </div>
  );
}
