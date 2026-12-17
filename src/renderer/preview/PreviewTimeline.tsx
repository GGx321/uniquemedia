import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Timeline } from "../../core/timeline";
import { m } from "../../i18n";
import { clockTime, rulerLabels } from "./formatTime";

const STEP_SEC = 0.5;
const BIG_STEP_SEC = 5;

type LaneKind = "bg" | "video" | "banner" | "text";

interface Block {
  from: number;
  to: number;
  kind: "bg" | "video" | "hidden" | "hold" | "banner" | "text";
}

/** What each track holds, in the copy's own seconds: the background for the
 *  length of the delay, the footage from 0 with its hidden part apart, the
 *  banner and the captions. A pause splits whichever blocks it falls in, in
 *  both footage lanes. A caption on for the whole video fills its lane. */
export function trackBlocks(t: Timeline): { bg: Block[]; video: Block[]; banner: Block[]; text: Block[] } {
  const M = t.mainSec;
  const R = Math.min(t.revealSec, M);
  const hold = t.banner?.pauses ? t.banner : null;
  const s = hold?.startSec ?? Infinity;
  const d = hold?.durationSec ?? 0;
  const keep = (list: Block[]): Block[] => list.filter((b) => b.to - b.from > 1e-6);
  const held: Block = { from: s, to: s + d, kind: "hold" };
  // Blocks on the footage's own clock, moved to the copy's: cut where the pause
  // starts, the held stretch put in, what follows pushed back by its length.
  const place = (pieces: Block[]): Block[] => {
    const out: Block[] = [];
    let cut = false;
    for (const p of pieces) {
      if (p.to <= s) out.push(p);
      else if (p.from >= s) {
        if (!cut) out.push(held);
        cut = true;
        out.push({ ...p, from: p.from + d, to: p.to + d });
      } else {
        out.push({ ...p, to: s }, held, { ...p, from: s + d, to: p.to + d });
        cut = true;
      }
    }
    return keep(out);
  };
  const bg = R > 0 ? place([{ from: 0, to: R, kind: "bg" }]) : [];
  const video = place(R > 0 ? [{ from: 0, to: R, kind: "hidden" }, { from: R, to: M, kind: "video" }] : [{ from: 0, to: M, kind: "video" }]);
  const b = t.banner;
  return {
    bg,
    video,
    banner: b ? [{ from: b.startSec, to: b.startSec + b.durationSec, kind: "banner" }] : [],
    text: (t.texts ?? []).map((x) => ({ from: x.startSec, to: x.endSec, kind: "text" as const })),
  };
}

/**
 * Tracks as in an editor, and the scrubber: the whole lane area is one slider.
 * Dragging seeks as the pointer moves; the clock is held while it does.
 */
export function PreviewTimeline({
  timeline,
  axisSec,
  t,
  misfit,
  textMisfit = false,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  timeline: Timeline;
  axisSec: number;
  t: number;
  misfit: boolean;
  /** A caption starts after the copy ends. */
  textMisfit?: boolean;
  onSeek: (sec: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  const lanes = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);
  const blocks = trackBlocks(timeline);
  const pct = (sec: number): string => `${Math.min(100, Math.max(0, (sec / axisSec) * 100))}%`;

  const seekFrom = (e: PointerEvent): void => {
    const r = lanes.current?.getBoundingClientRect();
    if (!r || r.width <= 0) return;
    onSeek(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * axisSec);
  };
  const onKey = (e: KeyboardEvent): void => {
    const step = e.shiftKey ? BIG_STEP_SEC : STEP_SEC;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowUp" ? t + step
      : e.key === "ArrowLeft" || e.key === "ArrowDown" ? t - step
      : e.key === "Home" ? 0
      : e.key === "End" ? axisSec
      : null;
    if (next === null) return;
    e.preventDefault();
    onSeek(next);
  };

  const isMisfit = (kind: LaneKind): boolean => (kind === "banner" && misfit) || (kind === "text" && textMisfit);
  const row = (kind: LaneKind, list: Block[]) => (
    <div className="pv-lane" key={kind}>
      {list.map((b, i) => (
        <span
          key={i}
          className={`pv-block is-${b.kind}${isMisfit(kind) ? " is-misfit" : ""}`}
          style={{ left: pct(b.from), width: `calc(${pct(b.to)} - ${pct(b.from)})` }}
        />
      ))}
    </div>
  );
  const tl = m().timeline;
  // The lane's kind is what the rest reads; its label only says it.
  const rows: [LaneKind, string, Block[]][] = [];
  if (blocks.bg.length > 0) rows.push(["bg", tl.background, blocks.bg]);
  rows.push(["video", tl.video, blocks.video]);
  if (blocks.banner.length > 0) rows.push(["banner", tl.banner, blocks.banner]);
  if (blocks.text.length > 0) rows.push(["text", tl.text, blocks.text]);

  return (
    <div className="pv-tl">
      <div className="pv-tl-labels" aria-hidden>
        <span className="pv-ruler-gap" />
        {rows.map(([kind, label]) => (
          <span key={kind} className={`micro-label pv-lane-label${isMisfit(kind) ? " is-misfit" : ""}`}>
            {label}
          </span>
        ))}
      </div>
      <div
        ref={lanes}
        className="pv-lanes"
        role="slider"
        tabIndex={0}
        aria-label={tl.position}
        aria-valuemin={0}
        aria-valuemax={Math.round(axisSec * 10) / 10}
        aria-valuenow={Math.round(t * 100) / 100}
        aria-valuetext={tl.positionText(clockTime(t), clockTime(axisSec))}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragging.current = true;
          onScrubStart();
          seekFrom(e);
        }}
        onPointerMove={(e) => dragging.current && seekFrom(e)}
        onPointerUp={(e) => {
          if (!dragging.current) return;
          dragging.current = false;
          e.currentTarget.releasePointerCapture(e.pointerId);
          onScrubEnd();
        }}
        onPointerCancel={() => {
          if (!dragging.current) return;
          dragging.current = false;
          onScrubEnd();
        }}
      >
        <div className="pv-ruler" aria-hidden>
          {rulerLabels(axisSec).map(({ sec: s, text }) => (
            <span key={s} className="pv-tick" style={{ left: pct(s) }}>
              <i />
              {/* the end is already the clock's total; its label would only crowd the last one */}
              {s / axisSec <= 0.92 && <b>{text}</b>}
            </span>
          ))}
        </div>
        {rows.map(([kind, , list]) => row(kind, list))}
        <span className="pv-head" style={{ left: pct(t) }} aria-hidden />
      </div>
    </div>
  );
}
