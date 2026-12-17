import type { BannerPick } from "../../../electron/ipc";
import { formatSec, m, secondsText } from "../../i18n";
import { basename, splitName } from "../util";
import { CrossGlyph, PlusGlyph } from "./glyphs";
import { RangeField } from "./RangeField";
import { SecondsField } from "./SecondsField";
import { isBannerMoved } from "../../core/bannerPlace";
import { MAX_BANNER_START_SEC, MIN_BANNER_SIZE } from "../../core/limits";

/** The banner as the settings hold it: the file the host recognised and what
 *  the user chose about it. */
export interface BannerValue extends BannerPick {
  /** Seconds from the start of the finished copy. */
  atSec: number;
  /** 0..1 */
  volume: number;
  pauseVideo: boolean;
  /** Against the banner fitted inside the frame; 1 is where it always was. */
  size: number;
  /** Where the middle of its card goes, in fractions of the frame; null is
   *  where the file has it. */
  at: { x: number; y: number } | null;
}

export function bannerFrom(pick: BannerPick, previous: BannerValue | null): BannerValue {
  // A banner swapped for another keeps how the user set it up.
  return {
    ...pick,
    atSec: previous?.atSec ?? 0,
    volume: previous?.volume ?? 1,
    pauseVideo: previous?.pauseVideo ?? false,
    size: previous?.size ?? 1,
    at: previous?.at ?? null,
  };
}

/**
 * The banner's own block: one action to choose a file while there is none,
 * its few settings once there is. Never folded away: a promo clip is what most
 * batches are for.
 */
export function BannerBlock({
  value,
  misfits,
  maxSize,
  onPick,
  onChange,
  onRemove,
}: {
  value: BannerValue | null;
  /** How many files of the list the banner does not fit. */
  misfits: number;
  /** The largest size at which the card still fits the previewed video's frame. */
  maxSize: number;
  onPick: () => void;
  onChange: (v: BannerValue) => void;
  onRemove: () => void;
}) {
  const t = m().banner;
  if (!value) {
    return (
      <div className="set-box">
        <span className="micro-label">{t.label}</span>
        <button type="button" className="banner-pick" onClick={onPick}>
          <PlusGlyph />
          {t.choose}
        </button>
        <p className="adv-note">{t.hint}</p>
      </div>
    );
  }
  const { stem, ext } = splitName(basename(value.path));
  return (
    <div className="set-box">
      <span className="micro-label">{t.label}</span>
      <div className="banner-file">
        <span className="banner-name" title={value.path}>
          <span className="file-stem">{stem}</span>
          {ext && <span className="file-ext">{ext}</span>}
        </span>
        <span className="banner-len">{secondsText(value.durationSec)}</span>
        <button type="button" className="file-remove banner-remove" aria-label={t.remove} onClick={onRemove}>
          <CrossGlyph />
        </button>
      </div>
      <div className="adv-row adv-row-static">
        <span className="adv-label">{t.appearsAfter}</span>
        <SecondsField label={t.appearsAfter} value={value.atSec} max={MAX_BANNER_START_SEC} onChange={(atSec) => onChange({ ...value, atSec })} />
      </div>
      <RangeField
        label={t.size}
        value={Math.min(value.size, maxSize)}
        min={MIN_BANNER_SIZE}
        max={maxSize}
        step={0.01}
        onChange={(size) => onChange({ ...value, size })}
      />
      {isBannerMoved(value) && (
        <button type="button" className="ghost-btn banner-reset" onClick={() => onChange({ ...value, size: 1, at: null })}>
          {t.reset}
        </button>
      )}
      <RangeField
        label={t.volume}
        value={value.volume}
        min={0}
        max={1}
        step={0.05}
        disabled={!value.hasAudio}
        valueText={value.hasAudio ? undefined : t.noAudio}
        onChange={(volume) => onChange({ ...value, volume })}
      />
      <label className="adv-row">
        <span className="adv-label-stack">
          {t.pause}
          <span className="adv-hint">{t.pauseHint}</span>
        </span>
        <input
          className="switch"
          aria-label={t.pause}
          type="checkbox"
          checked={value.pauseVideo}
          onChange={(e) => onChange({ ...value, pauseVideo: e.target.checked })}
        />
      </label>
      {misfits > 0 && (
        <p className="warn-line" role="status">{t.misfit(misfits)}</p>
      )}
    </div>
  );
}
