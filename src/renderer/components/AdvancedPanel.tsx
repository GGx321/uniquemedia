import { useId } from "react";
import { EDGE_MODES, FIRST_FRAME_MODES, IDENTITY_MODES, TILT_AXES } from "../../core/types";
import type { EdgeMode, FirstFrameMode, IdentityMode, MediaKind, TiltAxis } from "../../core/types";
import type { CoverPick } from "../../../electron/ipc";
import { basename } from "../util";

export interface AdvancedValue {
  strength: number;
  keepTrendAudio: boolean;
  allowMirror: boolean;
  targetDistance: number;
  identity: IdentityMode;
  edgeMode: EdgeMode;
  firstFrame: FirstFrameMode;
  /** The picture for `firstFrame: "photo"`, once chosen — path and thumbnail
   *  together, because the thumbnail is only ever shown beside the path it
   *  was read from. Kept across mode changes: flicking to «Чёрный» to compare
   *  should not cost the user the file they picked. */
  cover: CoverPick | null;
  /** «В рамке»: the video is shrunk onto a random nature background. Video only. */
  frame: boolean;
  /** «Метка CapCut»: adds the vicut/CapCut export key a file edited in CapCut
   *  carries. Only meaningful for a video in `iphone` mode; off by default, and
   *  the row that sets it is shown only then. */
  capcutMark: boolean;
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
  return EDGE_MODES.find((m) => m === value) ?? fallback;
}

/** «Сохранять края кадра»: Авто / Всегда / Никогда. `auto` decides from the
 *  picture, and is the default because it is right for both kinds of image. */
const EDGE_LABELS: Record<EdgeMode, string> = {
  auto: "Авто",
  fit: "Всегда",
  crop: "Никогда",
};

/** «Метаданные»: what a copy says about itself. Three states rather than a
 *  switch, because «Чисто» is neither on nor off — it is the absence of both
 *  the encoder's signature and the borrowed identity. */
const IDENTITY_LABELS: Record<IdentityMode, string> = {
  engine: "Движок",
  iphone: "iPhone",
  clean: "Чисто",
};

/** «Первый кадр»: what a copy opens on. The middle one is what the old
 *  switch did; the last one needs a picture, and gets a row of its own. */
const FIRST_FRAME_LABELS: Record<FirstFrameMode, string> = {
  off: "Выкл",
  black: "Чёрный",
  photo: "Фото",
};

/** «Ось наклона»: the tilt is about the vertical axis, the horizontal one, or both. */
const TILT_AXIS_LABELS: Record<TiltAxis, string> = {
  h: "Горизонталь",
  v: "Вертикаль",
  both: "Оба",
};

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
      {modes.map((m) => (
        <button
          key={m}
          type="button"
          role="radio"
          aria-checked={value === m}
          className="seg-btn"
          disabled={disabled}
          onClick={() => onChange(m)}
        >
          {labels[m]}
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
  return (
    <>
      <div className="adv-row adv-row-static">
        <span className="adv-label">
          <span id={labelId}>Первый кадр</span>
        </span>
        <Segmented
          labelId={labelId}
          modes={FIRST_FRAME_MODES}
          labels={FIRST_FRAME_LABELS}
          value={value}
          onChange={onChange}
        />
      </div>
      {value === "photo" && (
        <div className="adv-row adv-row-static cover-row">
          <span className="cover-pick">
            {cover ? (
              <>
                <img className="cover-thumb" src={cover.thumb} alt="Фото для первого кадра" />
                <span className="cover-name" title={cover.path}>{basename(cover.path)}</span>
              </>
            ) : (
              <span className="cover-name cover-empty">Фото не выбрано</span>
            )}
          </span>
          <button type="button" className="cover-btn" onClick={onPickCover} disabled={pickDisabled}>
            Выбрать фото
          </button>
        </div>
      )}
    </>
  );
}

/**
 * The three-way choice plus the ⓘ that explains it. A CSS tooltip in the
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
  value: IdentityMode;
  onChange: (identity: IdentityMode) => void;
  /** Locks the choice, not the ⓘ: what the modes mean stays readable. */
  disabled?: boolean;
}) {
  const labelId = useId();
  const tipId = useId();
  return (
    <div className="adv-row adv-row-static">
      <span className="adv-label">
        <span id={labelId}>Метаданные</span>
        <span className="info-wrap">
          <button
            type="button"
            className="info"
            aria-label="Что означают режимы"
            aria-describedby={tipId}
          >
            i
          </button>
          <span role="tooltip" id={tipId} className="tip">
            <p>
              <b>Движок</b> — метаданные исходника удалены, но в файле остаётся
              подпись кодировщика (ffmpeg, x264).
            </p>
            <p>
              <b>iPhone</b> — файл выглядит снятым на iPhone: контейнер QuickTime,
              дата съёмки, подписи Apple. Фото дополнительно получает модель, место
              и объектив. Следов кодировщика нет.
            </p>
            <p>
              <b>Чисто</b> — никаких метаданных и подписей. Голый файл.
            </p>
          </span>
        </span>
      </span>
      <Segmented
        labelId={labelId}
        modes={IDENTITY_MODES}
        labels={IDENTITY_LABELS}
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
  return (
    <>
      <div className="adv-row adv-row-static">
        <span className="adv-label">
          <span id={labelId}>Ось наклона</span>
        </span>
        <Segmented labelId={labelId} modes={TILT_AXES} labels={TILT_AXIS_LABELS} value={axis} onChange={onAxis} />
      </div>
      <label className="field">
        <span className="adv-slider-head">
          <span className="micro-label">Сила наклона</span>
          <span className="val">{Math.round(strength * 100)}%</span>
        </span>
        <input
          aria-label="Сила наклона"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={strength}
          onChange={(e) => onStrength(Number(e.target.value))}
          style={{ ["--pct" as string]: `${strength * 100}%` }}
        />
      </label>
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
}: {
  /** A still has no soundtrack, so the audio row is not shown for one. The kind
   *  is required rather than optional so that every call site has to say which
   *  media it is settings for, instead of defaulting into a dead toggle. */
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
}) {
  const set = (patch: Partial<AdvancedValue>) => onChange({ ...value, ...patch });
  const pct = ((value.strength - 0.5) / 1.0) * 100;
  // The edge mode reaches the render for a still, and for the cover of a
  // video whose first frame is a photo — the route hands the cover the same
  // setting. A setting that reaches the render has to be on screen.
  const edgesApply = kind === "photo" || value.firstFrame === "photo";
  return (
    <details className="advanced">
      <summary>
        <span className="chev" aria-hidden />
        Дополнительно
      </summary>
      <div className="advanced-body">
        <label className="field">
          <span className="adv-slider-head">
            <span className="micro-label">Сила изменений</span>
            <span className="val">{Math.round(value.strength * 100)}%</span>
          </span>
          <input
            aria-label="Сила изменений"
            type="range"
            min={0.5}
            max={1.5}
            step={0.1}
            value={value.strength}
            onChange={(e) => set({ strength: Number(e.target.value) })}
            style={{ ["--pct" as string]: `${pct}%` }}
          />
        </label>
        {kind !== "photo" && (
          <label className="adv-row">
            Сохранить оригинальный звук
            <input
              className="switch"
              aria-label="Сохранить оригинальный звук"
              type="checkbox"
              checked={value.keepTrendAudio}
              onChange={(e) => set({ keepTrendAudio: e.target.checked })}
            />
          </label>
        )}
        <label className="adv-row">
          Зеркальное отражение (отражает текст)
          <input
            className="switch"
            aria-label="Зеркальное отражение"
            type="checkbox"
            checked={value.allowMirror}
            onChange={(e) => set({ allowMirror: e.target.checked })}
          />
        </label>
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
            В рамке
            <input
              className="switch"
              aria-label="В рамке"
              type="checkbox"
              checked={value.frame}
              onChange={(e) => set({ frame: e.target.checked })}
            />
          </label>
        )}
        {kind !== "photo" && (
          <label className="adv-row">
            Искажение
            <input
              className="switch"
              aria-label="Искажение"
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
            Сохранять края кадра
            <span className="select-wrap">
              <select
                className="input adv-select"
                aria-label="Сохранять края кадра"
                value={value.edgeMode}
                onChange={(e) => set({ edgeMode: toEdgeMode(e.target.value, value.edgeMode) })}
              >
                {EDGE_MODES.map((m) => (
                  <option key={m} value={m}>{EDGE_LABELS[m]}</option>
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
            Метка CapCut
            <input
              className="switch"
              aria-label="Метка CapCut"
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
