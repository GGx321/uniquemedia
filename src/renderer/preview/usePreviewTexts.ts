import { useMemo } from "react";
import type { Size } from "../../core/bannerPlace";
import { placeText } from "../../core/textPlace";
import type { Timeline } from "../../core/timeline";
import { m } from "../../i18n";
import type { Selection } from "../selection";
import { textSelected } from "../selection";
import type { TextLayout } from "../text/drawText";
import { isWhole, MAX_TEXT_SIZE, MIN_TEXT_SIZE, type TextValue } from "../text/textLayer";
import type { CardPatch } from "./CardHandles";
import type { CardSpec } from "./PreviewStage";
import type { SceneText } from "./TextCanvas";
import type { PeekItem } from "./usePeek";
import type { Playback } from "./usePlayback";

/** The captions the preview can look at: timed ones, which are the only ones
 *  that may be off the picture. A caption on for the whole video needs no look. */
export function textPeekItems(usable: readonly TextValue[], timeline: Timeline): PeekItem[] {
  const items: PeekItem[] = [];
  usable.forEach((t, i) => {
    const span = timeline.texts?.[i];
    if (!span || isWhole(t) || span.endSec <= span.startSec) return;
    items.push({
      key: t.id,
      laid: JSON.stringify([t.text, t.font, t.color, t.backing, t.size, t.at, t.fromSec, t.toSec]),
      startSec: span.startSec,
      durationSec: span.endSec - span.startSec,
    });
  });
  return items;
}

/** Whether a caption is on the picture at `t`; one that runs to the copy's end
 *  is still on at that very moment. */
const isOn = (span: { startSec: number; endSec: number }, t: number, total: number): boolean =>
  t >= span.startSec && (span.endSec >= total ? t <= span.endSec : t < span.endSec);

export interface PreviewTextsInput {
  /** The captions that have text, in their order, as `timeline.texts` has them. */
  usable: readonly TextValue[];
  layouts: ReadonlyMap<string, TextLayout>;
  timeline: Timeline;
  out: Size | null;
  pb: Playback;
  selection: Selection;
  onSelect: (s: Selection) => void;
  /** Absent: nothing can be moved (a batch is running). */
  onChange?: (id: string, patch: CardPatch) => void;
  onRemove?: (id: string) => void;
}

/**
 * The captions that are on the picture now, ready to draw, and the cards
 * to move them by. The pictures are made once per layout and place, so the
 * clock running on does not make the canvases draw again.
 */
export function usePreviewTexts(a: PreviewTextsInput): { texts: SceneText[]; cards: CardSpec[] } {
  const { usable, layouts, timeline, out } = a;
  const placed = useMemo(() => {
    if (!out) return [];
    return usable.flatMap((t, i) => {
      const layout = layouts.get(t.id);
      const span = timeline.texts?.[i];
      if (!layout || layout.w <= 0 || !span) return [];
      const scene: SceneText = {
        id: t.id,
        layout,
        place: placeText(out, { w: layout.w, h: layout.h }, t.at),
        style: { key: t.font, color: t.color, backing: t.backing },
      };
      return [{ t, span, scene }];
    });
  }, [usable, layouts, timeline.texts, out]);

  const on = placed.filter((p) => isOn(p.span, a.pb.t, timeline.totalSec));
  const { onChange, onRemove } = a;
  const cards: CardSpec[] = onChange
    ? on.map(({ t, scene }) => ({
        key: t.id,
        card: scene.place.card,
        edit: {
          size: t.size,
          minSize: MIN_TEXT_SIZE,
          maxSize: MAX_TEXT_SIZE,
          onChange: (patch) => onChange(t.id, patch),
          scrub: a.pb.scrub,
          playing: a.pb.playing,
        },
        label: m().preview.textCard,
        selected: textSelected(a.selection, t.id),
        onSelect: () => a.onSelect({ kind: "text", id: t.id }),
        onDelete: onRemove ? () => onRemove(t.id) : undefined,
      }))
    : [];
  return { texts: on.map((p) => p.scene), cards };
}
