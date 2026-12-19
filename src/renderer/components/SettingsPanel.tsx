import type { CopyOptions, ExportFormat, PhotoCopyOptions, StartOptions } from "../../core/types";
import { isBannerMoved } from "../../core/bannerPlace";
import { MAX_BATCH_COPIES } from "../../core/limits";
import { m } from "../../i18n";
import type { BannerPick } from "../../../electron/ipc";
import type { BatchPlan, Verdict } from "../batchPlan";
import type { TextValue } from "../text/textLayer";
import { BatchFiles, type FileMark } from "./BatchFiles";
import { NField } from "./NField";
import { FormatSelect } from "./FormatSelect";
import { AdvancedPanel, type AdvancedValue } from "./AdvancedPanel";
import { BannerBlock, bannerFrom, type BannerValue } from "./BannerBlock";
import { FrameBlock } from "./FrameBlock";
import { UniquenessBlock } from "./UniquenessBlock";
import { RangeField } from "./RangeField";
import { RunButton } from "./RunButton";
import { TextBlock } from "./TextBlock";

export interface SettingsState {
  /** Copies of every file. */
  count: number;
  format: ExportFormat;
  /** «Уникализация»: off, nothing is drawn to make a copy differ. */
  uniquify: boolean;
  /** One banner for the whole batch. */
  banner: BannerValue | null;
  /** Captions over the videos, in their order; blank ones are kept but not used. */
  texts: TextValue[];
  advanced: AdvancedValue;
}

export const initialSettings: SettingsState = {
  count: 1,
  format: "original",
  uniquify: true,
  banner: null,
  texts: [],
  advanced: {
    keepTrendAudio: false,
    allowMirror: false,
    targetDistance: 38,
    strength: 1.0,
    // iPhone by default, as the switch this replaced defaulted to on.
    identity: "iphone",
    // Defaults to deciding from the picture: padding is invisible on a flat
    // background and a visible border on a photograph, and the user should not
    // have to know which one they dropped in.
    edgeMode: "auto",
    firstFrame: "off",
    cover: null,
    frame: false,
    frameDelaySec: 0,
    frameBackdrop: "nature",
    videoVolume: 1,
    // The CapCut export mark is off by default; it is offered only for a video
    // in iPhone mode (see AdvancedPanel).
    capcutMark: false,
    distortion: false,
    distortionAxis: "h",
    distortionStrength: 0.5,
  },
};

/** The half of the settings that means something for either medium. One state,
 *  two derivations — so a still never carries a soundtrack flag it cannot use. */
export function settingsToPhotoOptions(s: SettingsState): PhotoCopyOptions {
  return {
    uniquify: s.uniquify,
    strength: s.advanced.strength,
    exportFormat: s.format,
    allowMirror: s.advanced.allowMirror,
    targetDistance: s.advanced.targetDistance,
    identity: s.advanced.identity,
    edgeMode: s.advanced.edgeMode,
  };
}

export function settingsToOptions(s: SettingsState): CopyOptions {
  return {
    ...settingsToPhotoOptions(s),
    keepTrendAudio: s.advanced.keepTrendAudio,
    firstFrame: s.advanced.firstFrame,
    // The path alone: the thumbnail is the panel's, and main reads the file.
    coverPath: s.advanced.cover?.path ?? null,
    frame: s.advanced.frame,
    // The delay and the background belong to the frame: with it off they are not sent.
    ...(s.advanced.frame ? { frameDelaySec: s.advanced.frameDelaySec, frameBackdrop: s.advanced.frameBackdrop } : {}),
    videoVolume: s.advanced.videoVolume,
    banner: s.banner
      ? {
          path: s.banner.path,
          atSec: s.banner.atSec,
          volume: s.banner.volume,
          pauseVideo: s.banner.pauseVideo,
          // Only a moved banner says where: an untouched one sends what it always did.
          ...(isBannerMoved(s.banner) ? { size: s.banner.size, at: s.banner.at } : {}),
        }
      : null,
    // Video only: the CapCut mark is a MOV-container key, so it rides with the
    // video options, not the photo ones (like `keepTrendAudio` above).
    capcutMark: s.advanced.capcutMark,
    // Video only as well: the tilt is a video filter.
    distortion: s.advanced.distortion,
    distortionAxis: s.advanced.distortionAxis,
    distortionStrength: s.advanced.distortionStrength,
  };
}

/** What the batch sends: the full set when there is footage, the stills' own
 *  when there is none, so a hidden video setting never reaches a photo batch. */
export function batchOptions(s: SettingsState, plan: Pick<BatchPlan, "hasVideo">): StartOptions {
  return plan.hasVideo ? settingsToOptions(s) : settingsToPhotoOptions(s);
}

/**
 * Whether Run has to wait for a picture: the first frame is to be a photo,
 * none has been chosen, and the list has footage — a still has no first
 * frame to fill, so the mode (hidden for it) must not hold it back.
 */
export function coverMissing(hasVideo: boolean, s: SettingsState): boolean {
  if (!hasVideo) return false;
  return s.advanced.firstFrame === "photo" && s.advanced.cover === null;
}

/** The marks the file list shows, from what Run will do with each file. */
function marksOf(plan: BatchPlan): Map<string, FileMark> {
  const marks = new Map<string, FileMark>();
  const note = (v: Verdict): FileMark["note"] =>
    v.kind === "unusable" ? { text: v.reason, tone: "bad" } : v.kind === "misfit" ? { text: v.message, tone: "warn" } : undefined;
  for (const [path, v] of plan.verdicts) {
    marks.set(path, { reading: v.kind === "reading", note: note(v), preview: plan.preview?.path === path });
  }
  return marks;
}

export function SettingsPanel({
  files,
  plan,
  state,
  running,
  onPickFiles,
  onAddFiles,
  onRemoveFile,
  onClearFiles,
  onChange,
  onRun,
  onStop,
  onPickCover,
  onPickBanner,
  bannerMaxSize,
  selectedText,
  textMaxSize,
  onSelectText,
  onSelectBanner,
  videoSec,
  runNote = null,
  poster = null,
}: {
  files: string[];
  plan: BatchPlan;
  state: SettingsState;
  running: boolean;
  onPickFiles: () => void;
  onAddFiles: (paths: string[]) => void;
  onRemoveFile: (path: string) => void;
  onClearFiles: () => void;
  onChange: (s: SettingsState) => void;
  onRun: () => void;
  onStop: () => void;
  /** Opens the host's image dialog for the photo first frame. */
  onPickCover: () => void;
  /** Opens the host's dialog for the banner; the host puts the result on `state.banner`. */
  onPickBanner: () => void;
  /** The largest banner size that fits the previewed video's frame. */
  bannerMaxSize: number;
  /** The caption that is open, here and on the preview. */
  selectedText: string | null;
  /** The largest size the open caption can have on the previewed video. */
  textMaxSize: number;
  onSelectText: (id: string | null) => void;
  /** Setting the banner up picks it on the preview too. */
  onSelectBanner: () => void;
  /** The previewed video's length, for the stretch of a caption that gets timed. */
  videoSec: number | null;
  /** Why Run did not start, when it did not. */
  runNote?: string | null;
  /** A frame of the first video for the distortion preview. */
  poster?: string | null;
}) {
  const set = (patch: Partial<SettingsState>) => onChange({ ...state, ...patch });
  const setAdv = (patch: Partial<AdvancedValue>) => set({ advanced: { ...state.advanced, ...patch } });
  const adv = state.advanced;
  const queueSize = plan.send.length * state.count;
  const queueTooBig = queueSize > MAX_BATCH_COPIES;
  const canRun = plan.renderable > 0 && !plan.reading && !coverMissing(plan.hasVideo, state) && !queueTooBig;
  return (
    <div className="uniq-panel">
      <BatchFiles
        files={files}
        locked={running}
        onPick={onPickFiles}
        onAdd={onAddFiles}
        onRemove={onRemoveFile}
        onClear={onClearFiles}
        marks={marksOf(plan)}
      />
      {/* One switch for the whole group: a running batch took its settings at
          Run, and a change here would not reach it. The «Дополнительно» summary
          is not a control, so it still opens. */}
      <fieldset className="lock" disabled={running}>
        <div className="field-pair">
          <NField value={state.count} onChange={(count) => set({ count })} />
          <FormatSelect value={state.format} onChange={(format) => set({ format })} />
        </div>
        {plan.hasVideo && (
          <BannerBlock
            value={state.banner}
            misfits={plan.misfits}
            maxSize={bannerMaxSize}
            onPick={onPickBanner}
            onChange={(banner) => {
              set({ banner });
              onSelectBanner();
            }}
            onRemove={() => set({ banner: null })}
          />
        )}
        {/* Beside the banner, whose own volume it is weighed against. */}
        {plan.hasVideo && (
          <div className="set-box">
            <RangeField
              label={m().videoVolume}
              value={adv.videoVolume}
              min={0}
              max={1}
              step={0.05}
              onChange={(videoVolume) => setAdv({ videoVolume })}
            />
          </div>
        )}
        {plan.hasVideo && (
          <TextBlock
            texts={state.texts}
            selectedId={selectedText}
            maxSize={textMaxSize}
            videoSec={videoSec}
            misfits={plan.textMisfits}
            onChange={(texts) => set({ texts })}
            onSelect={onSelectText}
          />
        )}
        {plan.hasVideo && (
          <FrameBlock
            frame={adv.frame}
            delaySec={adv.frameDelaySec}
            misfits={plan.delayMisfits}
            backdrop={adv.frameBackdrop}
            onFrame={(frame) => setAdv({ frame })}
            onDelay={(frameDelaySec) => setAdv({ frameDelaySec })}
            onBackdrop={(frameBackdrop) => setAdv({ frameBackdrop })}
          />
        )}
        <UniquenessBlock
          on={state.uniquify}
          strength={adv.strength}
          allowMirror={adv.allowMirror}
          keepTrendAudio={adv.keepTrendAudio}
          showAudio={plan.hasVideo}
          onOn={(uniquify) => set({ uniquify })}
          onStrength={(strength) => setAdv({ strength })}
          onMirror={(allowMirror) => setAdv({ allowMirror })}
          onKeepAudio={(keepTrendAudio) => setAdv({ keepTrendAudio })}
        />
        <AdvancedPanel
          // With nothing in the list yet there is nothing to hide, so the panel
          // shows its full set; the files narrow it once they are read.
          kind={plan.hasVideo ? "video" : "photo"}
          alsoPhoto={plan.hasPhoto}
          value={adv}
          onChange={(advanced) => set({ advanced })}
          onPickCover={onPickCover}
          pickCoverDisabled={running}
          poster={poster}
        />
      </fieldset>
      {queueTooBig && (
        <p className="batch-notice" role="alert">
          {m().copies.tooMany(queueSize, MAX_BATCH_COPIES)}
        </p>
      )}
      {runNote && (
        <p className="batch-notice" role="alert">
          {runNote}
        </p>
      )}
      <div className="run-dock">
        <RunButton
          label={state.uniquify ? m().run.uniquify : m().run.process}
          disabled={!canRun}
          running={running}
          onClick={onRun}
          onStop={onStop}
        />
      </div>
    </div>
  );
}

/** What the host's banner dialog answered, folded into the settings. */
export function withBanner(s: SettingsState, pick: BannerPick): SettingsState {
  return { ...s, banner: bannerFrom(pick, s.banner) };
}
