import { useMemo } from "react";
import type { Size } from "../../core/bannerPlace";
import { placeText } from "../../core/textPlace";
import type { Timeline } from "../../core/timeline";
import { m } from "../../i18n";
import type { Selection } from "../selection";
import { textSelected } from "../selection";
import type { CaptionLayout } from "../text/drawText";
import { isWhole, MIN_TEXT_SIZE, type TextValue } from "../text/textLayer";
import type { CardPatch } from "./CardHandles";
import type { CardSpec } from "./PreviewStage";
import type { SceneText } from "./TextCanvas";
import type { PeekItem } from "./usePeek";
import type { Playback } from "./usePlayback";

/** Frame 0 of a copy lasts one frame at the usual rates. */
export const FIRST_FRAME_SEC = 1 / 30;

/** The captions the preview can look at: the timed ones, which may be off the
 *  picture. One on for the whole video needs a look only under a black or a
 *  cover first frame, where the player stands at the start. A caption the
 *  video does not reach stays in the list with nothing to show, so that coming
 *  back with another video is not taken for a change. */
export function textPeekItems(usable: readonly TextValue[], timeline: Timeline, firstFrame: boolean): PeekItem[] {
  return usable.flatMap((t, i): PeekItem[] => {
    const span = timeline.texts?.[i];
    const whole = isWhole(t);
    if (!span || (whole && !firstFrame)) return [];
    const startSec = whole ? FIRST_FRAME_SEC : span.startSec;
    const durationSec = span.endSec - startSec;
    return [
      {
        key: t.id,
        laid: durationSec > 0 ? JSON.stringify([t.text, t.font, t.color, t.backing, t.size, t.at, t.fromSec, t.toSec]) : null,
        startSec,
        durationSec,
        ...(whole ? { lookAtSec: startSec } : {}),
      },
    ];
  });
}

/** Whether a caption is on the picture at `t`; one that runs to the copy's end
 *  is still on at that very moment. */
const isOn = (span: { startSec: number; endSec: number }, t: number, total: number): boolean =>
  t >= span.startSec && (span.endSec >= total ? t <= span.endSec : t < span.endSec);

export interface PreviewTextsInput {
  /** The captions that have text, in their order, as `timeline.texts` has them. */
  usable: readonly TextValue[];
  layouts: ReadonlyMap<string, CaptionLayout>;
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
      const laid = layouts.get(t.id);
      const span = timeline.texts?.[i];
      if (!laid || laid.layout.w <= 0 || !span) return [];
      const { layout, maxSize } = laid;
      const scene: SceneText = {
        id: t.id,
        layout,
        place: placeText(out, { w: layout.w, h: layout.h }, t.at),
        style: { key: t.font, color: t.color, backing: t.backing },
      };
      return [{ t, span, scene, maxSize }];
    });
  }, [usable, layouts, timeline.texts, out]);

  const on = placed.filter((p) => isOn(p.span, a.pb.t, timeline.totalSec));
  const { onChange, onRemove } = a;
  const cards: CardSpec[] = onChange
    ? on.map(({ t, scene, maxSize }) => ({
        key: t.id,
        card: scene.place.card,
        edit: {
          size: Math.min(t.size, maxSize),
          minSize: MIN_TEXT_SIZE,
          maxSize,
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
