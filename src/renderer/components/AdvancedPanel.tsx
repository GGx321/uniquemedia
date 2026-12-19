import { useId } from "react";
import { RangeField } from "./RangeField";
import { EDGE_MODES, FIRST_FRAME_MODES, TILT_AXES, WINDOW_IDENTITY_MODES } from "../../core/types";
import type { EdgeMode, FirstFrameMode, FrameBackdrop, MediaKind, TiltAxis, WindowIdentityMode } from "../../core/types";
import type { CoverPick } from "../../../electron/ipc";
import { m } from "../../i18n";
import { basename } from "../util";

export interface AdvancedValue {
  strength: number;
  keepTrendAudio: boolean;
  allowMirror: boolean;
  targetDistance: number;
  identity: WindowIdentityMode;
  edgeMode: EdgeMode;
  firstFrame: FirstFrameMode;
  /** The picture for `firstFrame: "photo"`, once chosen — path and thumbnail
   *  together, because the thumbnail is only ever shown beside the path it
   *  was read from. Kept across mode changes: flicking to «Чёрный» to compare
   *  should not cost the user the file they picked. */
  cover: CoverPick | null;
  /** «В рамке»: the video is shrunk onto a background (`frameBackdrop`). Video only. */
  frame: boolean;
  /** «Метка CapCut»: adds the vicut/CapCut export key a file edited in CapCut
   *  carries. Only meaningful for a video in `iphone` mode; off by default, and
   *  the row that sets it is shown only then. */
  capcutMark: boolean;
  /** Seconds the frame shows the background alone before the footage fades in.
   *  Read only while `frame` is on; 0 means at once. */
  frameDelaySec: number;
  /** What the frame sits on: a nature picture, or the footage itself blurred.
   *  Read only while `frame` is on. */
  frameBackdrop: FrameBackdrop;
  /** The footage's own loudness over the whole copy, 0..1. Video only. */
  videoVolume: number;
  /** «Искажение»: a slight perspective tilt of the picture. Video only. */
  distortion: boolean;
  /** Which axis the tilt is about; only meaningful while `distortion` is on. */
  distortionAxis: TiltAxis;
  /** How hard the tilt is, 0..1; only meaningful while `distortion` is on. */
  distortionStrength: number;
}

/** Reading the answer back as one of the three modes rather than casting the
 *  select's string: an unrecognised value is simply not `fit` and would crop in
 *  silence, which is the damage the control exists to prevent. */
function toEdgeMode(value: string, fallback: EdgeMode): EdgeMode {
  return EDGE_MODES.find((mode) => mode === value) ?? fallback;
}

/** The preview's tilt, a pure function of the settings so it follows the slider
 *  live. One axis tilts up to 18 degrees; «Оба» splits that to 12 per axis so
 *  the combined lean stays comparable. `scale` keeps the leaning frame inside
 *  its container. */
function tiltTransform(axis: TiltAxis, strength: number): string {
  const single = Math.round(strength * 18 * 100) / 100;
  const each = Math.round(strength * 12 * 100) / 100;
  const rotations =
    axis === "h" ? `rotateY(${single}deg)`
    : axis === "v" ? `rotateX(${single}deg)`
    : `rotateX(${each}deg) rotateY(${each}deg)`;
  return `perspective(800px) ${rotations} scale(.9)`;
}

/** A segmented control in the identity row's register: a radiogroup of
 *  buttons, labelled by the text beside it. Also the app's mode switch, which
 *  is why it can be locked (while a batch runs) and widened (`className`). */
export function Segmented<M extends string>({
  labelId,
  modes,
  labels,
  value,
  onChange,
  disabled = false,
  className,
}: {
  labelId: string;
  modes: readonly M[];
  labels: Record<M, string>;
  value: M;
  onChange: (mode: M) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={className ? `seg ${className}` : "seg"} role="radiogroup" aria-labelledby={labelId}>
      {modes.map((mode) => (
        <button
          key={mode}
          type="button"
          role="radio"
          aria-checked={value === mode}
          className="seg-btn"
          disabled={disabled}
          onClick={() => onChange(mode)}
        >
          {labels[mode]}
        </button>
      ))}
    </div>
  );
}

/**
 * The first-frame choice and, under «Фото», the picture it needs: a button
 * that opens the host's image dialog, and — once one is chosen — its
 * thumbnail and file name. The panel never opens a dialog itself: the pick
 * is the host's (`onPickCover`), the same way the dropzone's is.
 */
function FirstFrameRow({
  value,
  cover,
  onChange,
  onPickCover,
  pickDisabled,
}: {
  value: FirstFrameMode;
  cover: CoverPick | null;
  onChange: (mode: FirstFrameMode) => void;
  onPickCover: () => void;
  pickDisabled: boolean;
}) {
  const labelId = useId();
  const t = m().firstFrame;
  return (
    <>
      <div className="adv-row adv-row-static">
        <span className="adv-label">
          <span id={labelId}>{t.label}</span>
        </span>
        <Segmented
          labelId={labelId}
          modes={FIRST_FRAME_MODES}
          labels={t}
          value={value}
          onChange={onChange}
        />
      </div>
      {value === "photo" && (
        <div className="adv-row adv-row-static cover-row">
          <span className="cover-pick">
            {cover ? (
              <>
                <img className="cover-thumb" src={cover.thumb} alt={t.coverAlt} />
                <span className="cover-name" title={cover.path}>{basename(cover.path)}</span>
              </>
            ) : (
              <span className="cover-name cover-empty">{t.coverNone}</span>
            )}
          </span>
          <button type="button" className="cover-btn" onClick={onPickCover} disabled={pickDisabled}>
            {t.choose}
          </button>
        </div>
      )}
    </>
  );
}

/**
 * The metadata choice plus the ⓘ that explains it. A CSS tooltip in the
 * app's own register rather than a native `title`, shown on hover and on
 * keyboard focus alike: the glyph is a real button, so Tab reaches it, and
 * `aria-describedby` ties the text to it for a screen reader. Positioned
 * against the row and spanning its width, so it cannot run past the panel
 * edge that `.advanced` clips at. Shared with the metadata mode, so the
 * choice reads the same in both places.
 */
export function IdentityRow({
  value,
  onChange,
  disabled = false,
}: {
  value: WindowIdentityMode;
  onChange: (identity: WindowIdentityMode) => void;
  /** Locks the choice, not the ⓘ: what the modes mean stays readable. */
  disabled?: boolean;
}) {
  const labelId = useId();
  const tipId = useId();
  const t = m().identity;
  return (
    <div className="adv-row adv-row-static">
      <span className="adv-label">
        <span id={labelId}>{t.label}</span>
        <span className="info-wrap">
          <button
            type="button"
            className="info"
            aria-label={t.info}
            aria-describedby={tipId}
          >
            i
          </button>
          <span role="tooltip" id={tipId} className="tip">
            <p>
              <b>{t.iphone}</b> — {t.tipIphone}
            </p>
            <p>
              <b>{t.clean}</b> — {t.tipClean}
            </p>
          </span>
        </span>
      </span>
      <Segmented
        labelId={labelId}
        modes={WINDOW_IDENTITY_MODES}
        labels={t}
        value={value}
        onChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}

/**
 * The distortion controls under the toggle: the axis, the strength, and a
 * preview of the source's frame leaning by that much. The preview is
 * decorative (`aria-hidden`) — the slider's percentage is the accessible value.
 */
function DistortionRow({
  axis,
  strength,
  poster,
  onAxis,
  onStrength,
}: {
  axis: TiltAxis;
  strength: number;
  poster: string | null;
  onAxis: (axis: TiltAxis) => void;
  onStrength: (strength: number) => void;
}) {
  const labelId = useId();
  const t = m().distortion;
  return (
    <>
      <div className="adv-row adv-row-static">
        <span className="adv-label">
          <span id={labelId}>{t.axis}</span>
        </span>
        <Segmented labelId={labelId} modes={TILT_AXES} labels={t} value={axis} onChange={onAxis} />
      </div>
      <RangeField label={t.strength} value={strength} min={0} max={1} step={0.05} onChange={onStrength} />
      <div className="tilt-preview" aria-hidden="true">
        <div className="tilt-preview-frame" style={{ transform: tiltTransform(axis, strength) }}>
          {poster ? <img src={poster} alt="" /> : null}
        </div>
      </div>
    </>
  );
}

export function AdvancedPanel({
  kind,
  value,
  onChange,
  onPickCover,
  pickCoverDisabled = false,
  poster = null,
  alsoPhoto = false,
}: {
  /** The video-only rows are not shown for a photo. The kind is required
   *  rather than optional so that every call site has to say which media it is
   *  settings for, instead of defaulting into a dead toggle. */
  kind: MediaKind;
  value: AdvancedValue;
  onChange: (v: AdvancedValue) => void;
  /** Opens the host's image dialog for the photo first frame; the host puts
   *  the result on `value.cover`. */
  onPickCover: () => void;
  /** While a batch runs: a pick the host refuses is reported on the same
   *  error channel as a failed batch, and the renderer's handler for that
   *  channel ends the batch on screen while ffmpeg keeps going. */
  pickCoverDisabled?: boolean;
  /** A frame of the source video (a data URL) for the distortion preview;
   *  null until there is a video, or when its frame could not be read. */
  poster?: string | null;
  /** The list holds stills beside the footage, so what only stills read (the
   *  edge mode) applies although `kind` is video. */
  alsoPhoto?: boolean;
}) {
  const set = (patch: Partial<AdvancedValue>) => onChange({ ...value, ...patch });
  // The edge mode reaches the render for a still, and for the cover of a
  // video whose first frame is a photo — the route hands the cover the same
  // setting. A setting that reaches the render has to be on screen.
  const t = m();
  const edgesApply = kind === "photo" || alsoPhoto || value.firstFrame === "photo";
  return (
    <details className="advanced">
      <summary>
        <span className="chev" aria-hidden />
        {t.advanced.label}
      </summary>
      <div className="advanced-body">
        {kind !== "photo" && (
          <FirstFrameRow
            value={value.firstFrame}
            cover={value.cover}
            onChange={(firstFrame) => set({ firstFrame })}
            onPickCover={onPickCover}
            pickDisabled={pickCoverDisabled}
          />
        )}
        {kind !== "photo" && (
          <label className="adv-row">
            {t.distortion.label}
            <input
              className="switch"
              aria-label={t.distortion.label}
              type="checkbox"
              checked={value.distortion}
              onChange={(e) => set({ distortion: e.target.checked })}
            />
          </label>
        )}
        {kind !== "photo" && value.distortion && (
          <DistortionRow
            axis={value.distortionAxis}
            strength={value.distortionStrength}
            poster={poster}
            onAxis={(distortionAxis) => set({ distortionAxis })}
            onStrength={(distortionStrength) => set({ distortionStrength })}
          />
        )}
        {edgesApply && (
          <label className="adv-row">
            {t.advanced.edges}
            <span className="select-wrap">
              <select
                className="input adv-select"
                aria-label={t.advanced.edges}
                value={value.edgeMode}
                onChange={(e) => set({ edgeMode: toEdgeMode(e.target.value, value.edgeMode) })}
              >
                {EDGE_MODES.map((mode) => (
                  <option key={mode} value={mode}>{t.advanced.edge[mode]}</option>
                ))}
              </select>
            </span>
          </label>
        )}
        <IdentityRow value={value.identity} onChange={(identity) => set({ identity })} />
        {/* The CapCut mark only means anything on a video in iPhone mode — it is
            the vicut export key such a file carries — so the row is shown only
            then, rather than offering a toggle that would do nothing. */}
        {kind !== "photo" && value.identity === "iphone" && (
          <label className="adv-row">
            {t.advanced.capcut}
            <input
              className="switch"
              aria-label={t.advanced.capcut}
              type="checkbox"
              checked={value.capcutMark}
              onChange={(e) => set({ capcutMark: e.target.checked })}
            />
          </label>
        )}
      </div>
    </details>
  );
}
