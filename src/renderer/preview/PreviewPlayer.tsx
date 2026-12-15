import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Api, BannerPick, CoverPick } from "../../../electron/ipc";
import { bannerFit, bannerMisfitMessage, footageSec, nominalTimeline, stateAt } from "../../core/timeline";
import type { CopyOptions, MediaInfo } from "../../core/types";
import { clockTime } from "./formatTime";
import { PreviewStage, type Scene } from "./PreviewStage";
import { PreviewTimeline } from "./PreviewTimeline";
import { buildLook, hasRandomLook, outputAspect, previewRecipe, type PreviewLook } from "./previewLook";
import { useClip } from "./useClip";
import { usePlayback } from "./usePlayback";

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
  /** Tests and the harness pass a fake; the app uses `window.api`. */
  api?: PreviewApi;
}

/** Frame 0 of a copy lasts one frame at the usual rates. */
const FIRST_FRAME_SEC = 1 / 30;
const SEED_BASE = 20250;
const SEED_STEP = 7919;

function useBackgrounds(wanted: boolean, api: PreviewApi): string[] | null {
  const [names, setNames] = useState<string[] | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    if (!wanted || names) return;
    let live = true;
    apiRef.current.previewBackgrounds().then(
      (list) => live && setNames(list),
      () => live && setNames([])
    );
    return () => {
      live = false;
    };
  }, [wanted, names]);
  return names;
}

export function PreviewPlayer(props: PreviewPlayerProps) {
  const { source, options, banner, cover, active, videoCount } = props;
  const api = props.api ?? window.api;
  const info = source?.info ?? null;
  const video = source !== null && info?.kind === "video";
  const bannerWanted = video && options.banner != null && banner !== null;

  const mainClip = useClip(video ? source.path : null, "source", api.previewSource, api.previewCancel);
  const bannerClip = useClip(bannerWanted ? banner.path : null, "banner", api.previewBanner, api.previewCancel);
  const backgrounds = useBackgrounds(video && options.frame, api);
  const [variant, setVariant] = useState(0);
  const [muted, setMuted] = useState(false);
  const mainRef = useRef<HTMLVideoElement | null>(null);
  const bannerRef = useRef<HTMLVideoElement | null>(null);

  const bannerSec = bannerClip.status === "ready" ? bannerClip.durationSec : (banner?.durationSec ?? 0);
  const timeline = useMemo(
    () =>
      nominalTimeline(
        info ? footageSec(info) : 0,
        {
          frame: options.frame,
          frameDelaySec: options.frameDelaySec,
          banner: bannerWanted && options.banner ? { atSec: options.banner.atSec, pauseVideo: options.banner.pauseVideo } : null,
        },
        bannerSec
      ),
    [info, options.frame, options.frameDelaySec, options.banner, bannerWanted, bannerSec]
  );
  const fit = bannerFit(timeline);
  const axisSec = Math.max(timeline.totalSec, timeline.banner ? timeline.banner.startSec + timeline.banner.durationSec : 0);

  const look = useMemo((): { look: PreviewLook } | { error: string } | null => {
    if (!video || !info) return null;
    if (options.frame && backgrounds === null) return null;
    try {
      const recipe = previewRecipe({ options, backgrounds: backgrounds ?? [] }, info, SEED_BASE + variant * SEED_STEP);
      return { look: buildLook(recipe, info) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Не удалось собрать превью." };
    }
  }, [video, info, options, backgrounds, variant]);

  const bannerOk = !bannerWanted || bannerClip.status === "ready" || bannerClip.status === "error";
  const ready = mainClip.status === "ready" && look !== null && "look" in look && bannerOk;
  const pb = usePlayback({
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
          firstFrame,
          main: mainRef,
          banner: bannerRef,
        }
      : null;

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
    if (!source) return <Note title="Превью появится здесь" text="Добавьте видео, и оно проиграется с вашими настройками." />;
    if (!video) return <Note title="В списке только фото" text="Превью показывает видео; у фото смотреть нечего." />;
    if (mainClip.status === "error") return <Note title="Превью не получилось" text={mainClip.message} tone="warn" />;
    if (look && "error" in look) return <Note title="Превью не получилось" text={look.error} tone="warn" />;
    if (!scene) return <Preparing />;
    return null;
  }

  return (
    <section className="pv" tabIndex={-1} onKeyDown={onKeyDown} aria-label="Превью">
      <header className="pv-head-row">
        {scene && (
          <span className="pv-size">
            {scene.look.out.w}×{scene.look.out.h}
          </span>
        )}
        <span className="pv-spacer" />
        {chrome && hasRandomLook(options) && (
          <button type="button" className="ghost-btn" onClick={() => setVariant((v) => v + 1)}>
            Другой вариант
          </button>
        )}
      </header>

      <div className="pv-stage-box">
        <PreviewStage aspect={aspect} scene={scene} onClick={pb.toggle}>
          {message}
        </PreviewStage>
      </div>

      {videoCount > 1 && <p className="pv-line">Это первое видео. Остальные будут сделаны с теми же настройками.</p>}
      {bannerClip.status === "error" && <p className="pv-line is-warn">Баннер не показан: {bannerClip.message}</p>}

      {chrome && (
        <div className="pv-transport">
          <button
            type="button"
            className="pv-play"
            onClick={pb.toggle}
            disabled={!ready}
            aria-label={pb.playing ? "Пауза" : "Воспроизвести"}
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
            aria-label={muted ? "Включить звук превью" : "Выключить звук превью"}
            title={muted ? "Звук превью выключен" : "Выключить звук превью"}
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
          misfit={!fit.fits}
          onSeek={pb.seek}
          onScrubStart={pb.scrub.begin}
          onScrubEnd={pb.scrub.end}
        />
      )}
      {!fit.fits && <p className="pv-line is-warn">{bannerMisfitMessage(fit, { pauses: timeline.banner?.pauses ?? false })}</p>}
    </section>
  );
}

function Note({ title, text, tone }: { title: string; text: string; tone?: "warn" }) {
  return (
    <div className={`pv-msg${tone === "warn" ? " is-warn" : ""}`} role={tone === "warn" ? "alert" : "status"}>
      <b>{title}</b>
      <span>{text}</span>
    </div>
  );
}

function Preparing() {
  return (
    <div className="pv-msg" role="status">
      <span className="pv-scan" aria-hidden />
      <b>Готовим превью…</b>
    </div>
  );
}

const PlayGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M3 1.6v8.8L10.2 6z" fill="currentColor" />
  </svg>
);
const PauseGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
    <path d="M2.8 1.8h2.4v8.4H2.8zM6.8 1.8h2.4v8.4H6.8z" fill="currentColor" />
  </svg>
);
const SpeakerGlyph = ({ off }: { off: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M2 5.2h2.2L7 2.8v8.4L4.2 8.8H2z" />
    {off ? <path d="M9.4 5.4l3 3.2M12.4 5.4l-3 3.2" /> : <path d="M9.4 5.2a2.6 2.6 0 0 1 0 3.6M10.9 3.6a5 5 0 0 1 0 6.8" />}
  </svg>
);
