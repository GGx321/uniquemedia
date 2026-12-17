import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Point, Size } from "../../core/bannerPlace";
import { DRAG_SLOP_PX, dragMiddle, dragSize, nudgeMiddle, nudgeSize } from "./cardDrag";

/** What a change on the preview says about a card. A size alone leaves the
 *  place as it was, and a place alone leaves the size. */
export interface CardPatch {
  size?: number;
  at?: Point | null;
}

export interface CardEdit {
  size: number;
  minSize: number;
  maxSize: number;
  onChange: (patch: CardPatch) => void;
  /** Dragging holds playback; `end` goes on if it was running. */
  scrub: { begin: () => void; end: () => void };
  /** While it plays the outline of the selected one shows only on hover or focus. */
  playing: boolean;
}

const CORNERS = ["tl", "tr", "bl", "br"] as const;

/** How far a handle hangs over its corner: half of its 10 px. Nearer to the
 *  frame's edge than that it moves in, as the stage cuts off what is outside. */
const HANDLE_HANG_PX = 5;
const hang = (gap: number): string => `${-Math.min(HANDLE_HANG_PX, Math.max(0, gap))}px`;

interface Drag {
  kind: "move" | "size";
  /** Whether the card was the selected one when the press began. */
  wasSelected: boolean;
  id: number;
  x0: number;
  y0: number;
  active: boolean;
  startMid: Point;
  startSize: number;
  /** The card's middle on the screen, which a corner is measured from. */
  centre: Point;
}

/**
 * The outline round a card (the banner or a caption) and, for the selected
 * one, its four corner handles, drawn in screen pixels over the stage (not
 * inside the scaled world) so the lines keep their width at any scale. A card
 * that is not selected has a thin outline on hover, and a press on it selects
 * it and drags at once. The cards lie in the order they are painted, so a press
 * takes what is seen there; only the selected one's frame and corners are
 * above them all. `card` is in the frame's pixels and `k` the stage's
 * scale; the pointer's way is divided by `k` once, in `dragMiddle`.
 */
export function CardHandles({
  edit,
  out,
  k,
  card,
  label,
  selected,
  onSelect,
  onToggle,
  onDelete,
}: {
  edit: CardEdit;
  out: Size;
  k: number;
  card: { x: number; y: number; w: number; h: number };
  /** The accessible name, which also says what the keys do. */
  label: string;
  selected: boolean;
  onSelect: () => void;
  /** A press that did not move on the selected card: what a click on the stage does. */
  onToggle: () => void;
  /** Delete and Backspace; absent for a card that cannot be removed here. */
  onDelete?: () => void;
}) {
  const layer = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);
  const [guide, setGuide] = useState({ x: false, y: false });
  const scrub = useRef(edit.scrub);
  scrub.current = edit.scrub;
  const middle = { x: card.x + card.w / 2, y: card.y + card.h / 2 };

  // The card goes away when its time ends: the keyboard goes back to the
  // player, or Space would stop working after a click on the card.
  useLayoutEffect(() => {
    const el = cardRef.current;
    return () => {
      if (el && el === document.activeElement) el.closest<HTMLElement>(".pv")?.focus({ preventScroll: true });
    };
  }, []);

  // Leaving the screen in the middle of a drag must not keep playback held.
  useEffect(
    () => () => {
      if (drag.current?.active) scrub.current.end();
    },
    []
  );

  const down = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || drag.current) return;
    // Corners exist on the selected card only.
    const corner = selected && e.target instanceof HTMLElement && e.target.dataset.corner !== undefined;
    const origin = layer.current?.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      kind: corner ? "size" : "move",
      wasSelected: selected,
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      active: false,
      startMid: middle,
      startSize: edit.size,
      centre: { x: (origin?.left ?? 0) + middle.x * k, y: (origin?.top ?? 0) + middle.y * k },
    };
    // A corner is outside the card, and the keys work on the card.
    if (corner) cardRef.current?.focus({ preventScroll: true });
    if (!selected) onSelect();
  };

  const move = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.active) {
      if (Math.hypot(dx, dy) < DRAG_SLOP_PX) return;
      d.active = true;
      setDragging(true);
      edit.scrub.begin();
    }
    if (d.kind === "move") {
      const r = dragMiddle({ out, card, startMid: d.startMid, delta: { x: dx, y: dy }, k });
      setGuide(r.guide);
      edit.onChange({ at: r.at });
    } else {
      const size = dragSize({
        startSize: d.startSize,
        min: edit.minSize,
        max: edit.maxSize,
        centre: d.centre,
        from: { x: d.x0, y: d.y0 },
        to: { x: e.clientX, y: e.clientY },
      });
      edit.onChange({ size });
    }
  };

  /** The one end of a drag: a release, a cancel, or the capture lost. */
  const finish = (e: PointerEvent<HTMLDivElement>, toggle: boolean): void => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    setDragging(false);
    setGuide({ x: false, y: false });
    if (d.active) edit.scrub.end();
    // A press that selected the card did only that.
    else if (toggle && d.wasSelected) onToggle();
  };

  const key = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? 0.05 : 0.01;
    const arrows: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const arrow = arrows[e.key];
    if ((e.key === "Delete" || e.key === "Backspace") && onDelete) {
      e.preventDefault();
      onDelete();
    } else if (arrow) {
      e.preventDefault();
      edit.onChange({ at: nudgeMiddle(out, card, middle, arrow) });
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      edit.onChange({ size: nudgeSize(edit.size, 1, edit.minSize, edit.maxSize) });
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      edit.onChange({ size: nudgeSize(edit.size, -1, edit.minSize, edit.maxSize) });
    }
  };

  const box = { left: `${card.x * k}px`, top: `${card.y * k}px`, width: `${card.w * k}px`, height: `${card.h * k}px` };
  return (
    <div
      className="pv-card-layer"
      ref={layer}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
      onLostPointerCapture={(e) => finish(e, false)}
      // The press already did what a click on the stage does.
      onClick={(e) => e.stopPropagation()}
    >
      {guide.x && <span className="pv-guide is-v" style={{ left: `${(out.w / 2) * k}px` }} aria-hidden />}
      {guide.y && <span className="pv-guide is-h" style={{ top: `${(out.h / 2) * k}px` }} aria-hidden />}
      <div
        ref={cardRef}
        className={`pv-card${selected ? "" : " is-idle"}${dragging ? " is-dragging" : ""}`}
        role="group"
        tabIndex={0}
        aria-label={label}
        aria-current={selected ? "true" : undefined}
        style={box}
        onKeyDown={key}
      />
      {selected && (
        <div className={`pv-frame${edit.playing ? " is-quiet" : ""}${dragging ? " is-dragging" : ""}`} style={box}>
          {CORNERS.map((c) => (
            <span
              key={c}
              className={`pv-handle is-${c}`}
              data-corner={c}
              style={{
                ...(c[0] === "t" ? { top: hang(card.y * k) } : { bottom: hang((out.h - card.y - card.h) * k) }),
                ...(c[1] === "l" ? { left: hang(card.x * k) } : { right: hang((out.w - card.x - card.w) * k) }),
              }}
              // The press would hand the keyboard to the player behind.
              onMouseDown={(e) => e.preventDefault()}
              aria-hidden
            />
          ))}
        </div>
      )}
    </div>
  );
}
