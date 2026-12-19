import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { BannerPlacement } from "../../core/bannerPlace";
import type { TimelineState } from "../../core/timeline";
import { BlurBackdrop } from "./BlurBackdrop";
import { CardHandles, type CardEdit } from "./CardHandles";
import type { PreviewLook } from "./previewLook";
import { TextCanvas, type SceneText } from "./TextCanvas";

export interface Scene {
  look: PreviewLook;
  /** The source's own size, which the rotation and the zoom are done in. */
  src: { width: number; height: number };
  state: TimelineState;
  mainUrl: string;
  bannerUrl: string | null;
  /** Where the banner lands in the frame, from the same function the render uses. */
  bannerPlace: BannerPlacement | null;
  /** The captions that are on at this moment, in their order. */
  texts: SceneText[];
  /** Frame 0 of the copy: black, or the cover's picture. */
  firstFrame: { kind: "black" } | { kind: "cover"; src: string } | null;
  main: RefObject<HTMLVideoElement | null>;
  banner: RefObject<HTMLVideoElement | null>;
}

/** What can be picked up and moved on the stage: the banner or a caption. */
export interface CardSpec {
  key: string;
  /** Where it lies in the frame's pixels. */
  card: { x: number; y: number; w: number; h: number };
  edit: CardEdit;
  label: string;
  selected: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}

const px = (n: number): string => `${Number(n.toFixed(3))}px`;

/**
 * A tilted layer's silhouette is anti-aliased where it meets the canvas clip,
 * which draws a dark hairline round the picture. Growing the silhouette by a
 * pixel and a half (about its centre, after the tilt) puts its edge outside the
 * clip; the picture moves by at most that much at the very edge.
 */
const OVERSCAN_PX = 1.5;
function overscan(f: { w: number; h: number }): string {
  const sx = 1 + (2 * OVERSCAN_PX) / f.w;
  const sy = 1 + (2 * OVERSCAN_PX) / f.h;
  return `translate(${px(f.w / 2)},${px(f.h / 2)}) scale(${sx},${sy}) translate(${px(-f.w / 2)},${px(-f.h / 2)})`;
}

/** The width of an element, followed. */
function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/**
 * The output frame with its layers in the order the render stacks them:
 * background, footage in its box (opacity is the fade), banner, captions,
 * first frame.
 * Everything inside is laid out in OUTPUT pixels and scaled as one piece to
 * the room the stage has, so the numbers of the recipe can be used as they
 * are. The stage keeps the output's shape and takes the most it can.
 */
export function PreviewStage({
  aspect,
  scene,
  onClick,
  cards,
  children,
}: {
  aspect: number;
  scene: Scene | null;
  onClick?: () => void;
  /** Absent: nothing can be moved here (a batch is running). */
  cards?: CardSpec[];
  children?: ReactNode;
}) {
  const [ref, width] = useWidth();
  const out = scene?.look.out;
  const k = out && width > 0 ? width / out.w : 0;
  return (
    <div
      ref={ref}
      className={`pv-stage${scene ? " is-live" : ""}`}
      style={{ aspectRatio: String(aspect), width: `min(100cqw, ${Math.round(aspect * 10000) / 100}cqh)` }}
      onClick={scene ? onClick : undefined}
    >
      <span className="crop-mark tl" aria-hidden />
      <span className="crop-mark tr" aria-hidden />
      <span className="crop-mark bl" aria-hidden />
      <span className="crop-mark br" aria-hidden />
      {scene && out && (
        <div
          className="pv-world"
          style={{ width: px(out.w), height: px(out.h), transform: `scale(${k})`, visibility: k > 0 ? "visible" : "hidden" }}
        >
          <Layers scene={scene} k={k} />
        </div>
      )}
      {/* Kept in their order: moving a card's element in the document would drop
          the pointer it has captured. The selected one is raised by its class. */}
      {scene && out && k > 0 &&
        cards?.map((c) => (
          <CardHandles
            key={c.key}
            edit={c.edit}
            out={out}
            k={k}
            card={c.card}
            label={c.label}
            selected={c.selected}
            onSelect={c.onSelect}
            onToggle={() => onClick?.()}
            onDelete={c.onDelete}
          />
        ))}
      {children}
    </div>
  );
}

function Layers({ scene, k }: { scene: Scene; k: number }) {
  const { look, src, state } = scene;
  const { place, canvas, scale, frame, fit } = look;
  return (
    <>
      {look.background && <img className="pv-bg" src={`./frame-backgrounds/${look.background}`} alt="" draggable={false} />}
      {look.backdrop && (
        <BlurBackdrop
          blur={look.backdrop}
          out={look.out}
          mirror={look.mirror}
          filter={look.filter}
          main={scene.main}
          mainUrl={scene.mainUrl}
        />
      )}
      <div
        className="pv-footage"
        style={{ left: px(place.x), top: px(place.y), width: px(place.w), height: px(place.h), opacity: state.mainOpacity }}
      >
        <div className="pv-canvas" style={{ width: px(canvas.w), height: px(canvas.h), transform: `scale(${scale.x},${scale.y})` }}>
          <div className="pv-flip" style={{ transform: look.mirror ? "scaleX(-1)" : undefined }}>
            <div
              className="pv-tilt"
              style={{
                width: px(frame.w),
                height: px(frame.h),
                transform: `translate(${px(fit.x)},${px(fit.y)}) scale(${fit.s})${look.tilt ? ` ${overscan(frame)} ${look.tilt}` : ""}`,
              }}
            >
              <div
                className="pv-rot"
                style={{
                  width: px(src.width),
                  height: px(src.height),
                  left: px((frame.w - src.width) / 2),
                  top: px((frame.h - src.height) / 2),
                  transform: look.rotateDeg !== 0 ? `rotate(${look.rotateDeg}deg)` : undefined,
                }}
              >
                <video
                  ref={scene.main}
                  className="pv-video"
                  src={scene.mainUrl}
                  playsInline
                  preload="auto"
                  style={{
                    width: px(src.width),
                    height: px(src.height),
                    transform: look.zoom !== 1 ? `scale(${look.zoom})` : undefined,
                    filter: look.filter || undefined,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
      {scene.bannerUrl && scene.bannerPlace && (
        <video
          ref={scene.banner}
          className="pv-banner"
          src={scene.bannerUrl}
          playsInline
          preload="auto"
          style={{
            left: px((look.out.w - scene.bannerPlace.w) / 2 + scene.bannerPlace.dx),
            top: px((look.out.h - scene.bannerPlace.h) / 2 + scene.bannerPlace.dy),
            width: px(scene.bannerPlace.w),
            height: px(scene.bannerPlace.h),
            visibility: state.bannerSec !== null ? "visible" : "hidden",
          }}
        />
      )}
      {/* No bitmap before the stage has a scale: it would be drawn at a pixel. */}
      {k > 0 && scene.texts.map((t) => (
        <TextCanvas key={t.id} layout={t.layout} place={t.place} style={t.style} k={k} />
      ))}
      {scene.firstFrame?.kind === "black" && <div className="pv-first" />}
      {scene.firstFrame?.kind === "cover" && (
        <div className="pv-first">
          <img src={scene.firstFrame.src} alt="" draggable={false} />
        </div>
      )}
    </>
  );
}
