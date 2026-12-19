import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Api, BannerPick, CoverPick } from "../../../electron/ipc";
import { maxBannerSize, placeBanner } from "../../core/bannerPlace";
import { MIN_BANNER_SIZE } from "../../core/limits";
import { footageSec, nominalTimeline, stateAt, timelineMisfit } from "../../core/timeline";
import type { CopyOptions, MediaInfo } from "../../core/types";
import { m } from "../../i18n";
import { useLang } from "../lang";
import type { Selection } from "../selection";
import type { CaptionLayout } from "../text/drawText";
import { textTimes, usableTexts, type TextValue } from "../text/textLayer";
import type { CardPatch } from "./CardHandles";
import { clockTime } from "./formatTime";
import { PreviewStage, type CardSpec, type Scene } from "./PreviewStage";
import { Note, PauseGlyph, PlayGlyph, Preparing, SpeakerGlyph, useBackgrounds } from "./PreviewParts";
import { PreviewTimeline } from "./PreviewTimeline";
import { buildLook, hasRandomLook, outputAspect, previewRecipe, type PreviewLook } from "./previewLook";
import { useClip } from "./useClip";
import { usePeek, type PeekItem } from "./usePeek";
import { usePlayback } from "./usePlayback";
import { FIRST_FRAME_SEC, textPeekItems, usePreviewTexts } from "./usePreviewTexts";

export type PreviewApi = Pick<Api, "previewSource" | "previewBanner" | "previewCancel" | "previewBackgrounds">;

export interface PreviewPlayerProps {
  /** The first video of the list; a photo there says "only photos". */
  source: { path: string; info: MediaInfo } | null;
  options: CopyOptions;
  banner: BannerPick | null;
  cover: CoverPick | null;
  /** False (hidden, or a batch is running) pauses and releases the sound. */
  active: boolean;
  videoCount: number;
  /** The captions of the window, blank ones included. */
  texts?: TextValue[];
  /** Their pictures for the previewed video's shape, by id. */
  layouts?: ReadonlyMap<string, CaptionLayout>;
  /** What is picked, in the panel or here. */
  selection?: Selection;
  onSelect?: (s: Selection) => void;
  /** Moving and resizing the banner on the picture: absent while a batch runs. */
  onBannerChange?: (patch: CardPatch) => void;
  /** The same for a caption, and removing it with Delete. */
  onTextChange?: (id: string, patch: CardPatch) => void;
  onTextRemove?: (id: string) => void;
  /** Tests and the harness pass a fake; the app uses `window.api`. */
  api?: PreviewApi;
}

const SEED_BASE = 20250;
const SEED_STEP = 7919;
const NO_TEXTS: TextValue[] = [];
const NO_LAYOUTS: ReadonlyMap<string, CaptionLayout> = new Map();
const NOBODY: Selection = null;

export function PreviewPlayer(props: PreviewPlayerProps) {
  const { source, options, banner, cover, active, videoCount, onBannerChange, onTextChange, onTextRemove } = props;
  const { texts = NO_TEXTS, layouts = NO_LAYOUTS, selection = NOBODY } = props;
  const onSelect = props.onSelect ?? noSelect;
  const api = props.api ?? window.api;
  const lang = useLang();
  const t = m().preview;
  const info = source?.info ?? null;
  const video = source !== null && info?.kind === "video";
  const bannerWanted = video && options.banner != null && banner !== null;

  const mainClip = useClip(video ? source.path : null, "source", api.previewSource, api.previewCancel);
  const bannerClip = useClip(bannerWanted ? banner.path : null, "banner", api.previewBanner, api.previewCancel);
  // The blurred backdrops are made of the footage: no pack to list for them.
  const nature = options.frame && (options.frameBackdrop ?? "nature") === "nature";
  const backgrounds = useBackgrounds(video && nature, api);
  const [variant, setVariant] = useState(0);
  const [muted, setMuted] = useState(false);
  const mainRef = useRef<HTMLVideoElement | null>(null);
  const bannerRef = useRef<HTMLVideoElement | null>(null);

  const usable = useMemo(() => usableTexts(texts), [texts]);
  const spanKey = JSON.stringify(textTimes(usable));
  const bannerSec = bannerClip.status === "ready" ? bannerClip.durationSec : (banner?.durationSec ?? 0);
  const timeline = useMemo(
    () =>
      nominalTimeline(
        info ? footageSec(info) : 0,
        {
          frame: options.frame,
          frameDelaySec: options.frameDelaySec,
          banner: bannerWanted && options.banner ? { atSec: options.banner.atSec, pauseVideo: options.banner.pauseVideo } : null,
          texts: textTimes(usable),
        },
        bannerSec
      ),
    // `spanKey` stands for the captions' times: the rest of them does not matter here.
    [info, options.frame, options.frameDelaySec, options.banner?.atSec, options.banner?.pauseVideo, bannerWanted, bannerSec, spanKey]
  );
  const misfit = video ? timelineMisfit(timeline) : null;
  const axisSec = Math.max(timeline.totalSec, timeline.banner ? timeline.banner.startSec + timeline.banner.durationSec : 0);

  // The look does not read the banner, so a banner that is moved or resized
  // must not rebuild it: the options it sees change only with the rest.
  const lookKey = JSON.stringify({ ...options, banner: null });
  const lookOptions = useMemo(() => options, [lookKey]);
  const look = useMemo((): { look: PreviewLook } | { error: string } | null => {
    if (!video || !info) return null;
    if (nature && backgrounds === null) return null;
    try {
      const recipe = previewRecipe({ options: lookOptions, backgrounds: backgrounds ?? [] }, info, SEED_BASE + variant * SEED_STEP);
      return { look: buildLook(recipe, info) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : m().preview.buildFailed };
    }
    // The language is a dependency because the failure's fallback sentence is in it.
  }, [video, info, lookOptions, nature, backgrounds, variant, lang]);

  const bannerPlan = useMemo(() => {
    if (!bannerWanted || !banner || !look || !("look" in look)) return null;
    const picture = { w: banner.width, h: banner.height };
    const out = look.look.out;
    return {
      place: placeBanner(out, picture, banner.box, { size: options.banner?.size, at: options.banner?.at }),
      maxSize: maxBannerSize(out, picture, banner.box),
    };
  }, [bannerWanted, banner, look, options.banner?.size, options.banner?.at]);

  const bannerOk = !bannerWanted || bannerClip.status === "ready" || bannerClip.status === "error";
  const ready = mainClip.status === "ready" && look !== null && "look" in look && bannerOk;
  const playback = usePlayback({
    timeline,
    endSec: axisSec,
    active,
    ready,
    main: mainRef,
    banner: bannerRef,
    mainVolume: options.videoVolume ?? 1,
    bannerVolume: options.banner?.volume ?? 1,
    muted,
  });
  const bt = timeline.banner;
  // There as long as a banner is chosen, with nothing to show while its clip or
  // the video is missing: coming back is not a change.
  const bannerPeek: PeekItem[] = banner
    ? [
        {
          key: "banner",
          laid:
            bt && mainClip.status === "ready" && bannerClip.status === "ready"
              ? JSON.stringify([banner.path, options.banner?.size, options.banner?.at])
              : null,
          startSec: bt?.startSec ?? 0,
          durationSec: bt?.durationSec ?? 0,
          edgeSec: 1,
        },
      ]
    : [];
  const firstFrameOn = options.firstFrame === "black" || (options.firstFrame === "photo" && cover !== null);
  const pb = usePeek(playback, [...bannerPeek, ...textPeekItems(usable, timeline, firstFrameOn)]);

  const out = look && "look" in look ? look.look.out : null;
  const captions = usePreviewTexts({
    usable,
    layouts,
    timeline,
    out,
    pb,
    selection,
    onSelect,
    onChange: onTextChange,
    onRemove: onTextRemove,
  });

  const state = stateAt(timeline, pb.t);
  const firstFrame: Scene["firstFrame"] =
    pb.t >= FIRST_FRAME_SEC ? null
    : options.firstFrame === "black" ? { kind: "black" }
    : options.firstFrame === "photo" && cover ? { kind: "cover", src: cover.thumb }
    : null;

  const scene: Scene | null =
    ready && look && "look" in look && mainClip.status === "ready" && info
      ? {
          look: look.look,
          src: { width: info.width, height: info.height },
          state,
          mainUrl: mainClip.url,
          bannerUrl: bannerClip.status === "ready" ? bannerClip.url : null,
          bannerPlace: bannerPlan?.place ?? null,
          texts: captions.texts,
          firstFrame,
          main: mainRef,
          banner: bannerRef,
        }
      : null;

  const cards: CardSpec[] = [
    ...(onBannerChange && bannerPlan && scene?.bannerPlace && state.bannerSec !== null
      ? [
          {
            key: "banner",
            card: scene.bannerPlace.card,
            edit: {
              size: Math.min(options.banner?.size ?? 1, bannerPlan.maxSize),
              minSize: MIN_BANNER_SIZE,
              maxSize: bannerPlan.maxSize,
              onChange: onBannerChange,
              scrub: pb.scrub,
              playing: pb.playing,
            },
            label: t.bannerCard,
            selected: selection?.kind === "banner",
            onSelect: () => onSelect({ kind: "banner" }),
          },
        ]
      : []),
    ...captions.cards,
  ];

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== " " || (e.target instanceof Element && e.target.closest("button"))) return;
    e.preventDefault();
    pb.toggle();
  };

  const failed = mainClip.status === "error" || (look !== null && "error" in look);
  const chrome = video && !failed;
  const aspect = scene ? scene.look.out.w / scene.look.out.h : outputAspect(options, info);
  const message = stageMessage();
  function stageMessage(): ReactNode {
    if (!source) return <Note title={t.emptyTitle} text={t.emptyText} />;
    if (!video) return <Note title={t.photosTitle} text={t.photosText} />;
    if (mainClip.status === "error") return <Note title={t.failedTitle} text={mainClip.message} tone="warn" />;
    if (look && "error" in look) return <Note title={t.failedTitle} text={look.error} tone="warn" />;
    if (!scene) return <Preparing />;
    return null;
  }

  return (
    <section className="pv" tabIndex={-1} onKeyDown={onKeyDown} aria-label={t.label}>
      <header className="pv-head-row">
        {scene && (
          <span className="pv-size">
            {scene.look.out.w}×{scene.look.out.h}
          </span>
        )}
        <span className="pv-spacer" />
        {chrome && hasRandomLook(options) && (
          <button type="button" className="ghost-btn" onClick={() => setVariant((v) => v + 1)}>
            {t.another}
          </button>
        )}
      </header>

      <div className="pv-stage-box">
        <PreviewStage aspect={aspect} scene={scene} onClick={pb.toggle} cards={cards}>
          {message}
        </PreviewStage>
      </div>

      {videoCount > 1 && <p className="pv-line">{t.firstOfMany}</p>}
      {bannerClip.status === "error" && <p className="pv-line is-warn">{t.bannerNotShown(bannerClip.message)}</p>}

      {chrome && (
        <div className="pv-transport">
          <button
            type="button"
            className="pv-play"
            onClick={pb.toggle}
            disabled={!ready}
            aria-label={pb.playing ? t.pause : t.play}
          >
            {pb.playing ? <PauseGlyph /> : <PlayGlyph />}
          </button>
          <span className="pv-time">
            {clockTime(pb.t)}
            <i> / </i>
            {clockTime(axisSec)}
          </span>
          <span className="pv-spacer" />
          <button
            type="button"
            className={`pv-mute${muted ? " is-on" : ""}`}
            onClick={() => setMuted((m) => !m)}
            aria-pressed={muted}
            aria-label={muted ? t.unmute : t.mute}
            title={muted ? t.muted : t.mute}
          >
            <SpeakerGlyph off={muted} />
          </button>
        </div>
      )}
      {chrome && axisSec > 0 && (
        <PreviewTimeline
          timeline={timeline}
          axisSec={axisSec}
          t={pb.t}
          misfit={misfit?.kind === "banner"}
          textMisfit={misfit?.kind === "text"}
          onSeek={pb.seek}
          onScrubStart={pb.scrub.begin}
          onScrubEnd={pb.scrub.end}
        />
      )}
      {misfit && <p className="pv-line is-warn">{misfit.message}</p>}
    </section>
  );
}

const noSelect = (): void => {};
