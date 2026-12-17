import { useEffect, useRef, useState } from "react";
import { createLatest } from "../preview/latest";
import { canvasMeasure, layoutText, unitFrameWidth, type Measure, type TextLayout } from "./drawText";
import { loadFace } from "./fontsReady";
import type { TextFontKey } from "./fonts";
import type { TextValue } from "./textLayer";

/** What laying out needs from the page; the tests give their own. */
export interface LayoutEnv {
  load: (key: TextFontKey, text: string) => Promise<unknown>;
  measureFor: (key: TextFontKey) => Measure | null;
}
const pageEnv: LayoutEnv = { load: loadFace, measureFor: canvasMeasure };

/** What a layout depends on: not the colour and not the place. */
const keyOf = (t: TextValue, aspect: number): string => [t.id, t.text, t.font, t.size, t.backing, aspect].join("\u0001");

interface Entry { key: string; layout: TextLayout }

/**
 * The layout of every caption, once its face is there. A caption's layout is
 * made again only when its text, face, size, backing or the frame's shape
 * change, so moving or colouring one hands back the very same object and
 * nothing is drawn again. The newest request wins: a slow face for an older
 * text cannot replace the layout of a newer one.
 */
export function useTextLayouts(texts: readonly TextValue[], aspect: number, env: LayoutEnv = pageEnv): ReadonlyMap<string, TextLayout> {
  const [layouts, setLayouts] = useState<ReadonlyMap<string, TextLayout>>(new Map());
  const cache = useRef(new Map<string, Entry>());
  const shown = useRef<ReadonlyMap<string, TextLayout>>(layouts);
  const latest = useRef(createLatest());
  const envRef = useRef(env);
  envRef.current = env;
  const wanted = texts.map((t) => keyOf(t, aspect)).join("\u0002");

  useEffect(() => {
    const current = latest.current;
    const isLatest = current.begin();
    const e = envRef.current;
    void Promise.all(
      texts.map(async (t): Promise<[string, Entry] | null> => {
        const key = keyOf(t, aspect);
        const hit = cache.current.get(t.id);
        if (hit && hit.key === key) return [t.id, hit];
        await e.load(t.font, t.text);
        const measure = e.measureFor(t.font);
        if (!measure) return null;
        return [t.id, { key, layout: layoutText({ text: t.text, size: t.size, frameW: unitFrameWidth(aspect), backing: t.backing, measure }) }];
      })
    ).then((done) => {
      if (!isLatest()) return;
      const next = new Map<string, Entry>();
      for (const d of done) if (d) next.set(d[0], d[1]);
      cache.current = next;
      const prev = shown.current;
      if (prev.size === next.size && [...next].every(([id, entry]) => prev.get(id) === entry.layout)) return;
      shown.current = new Map([...next].map(([id, entry]) => [id, entry.layout]));
      setLayouts(shown.current);
    });
    return () => current.cancel();
    // `wanted` holds everything the layouts read from the captions.
  }, [wanted]);

  return layouts;
}
