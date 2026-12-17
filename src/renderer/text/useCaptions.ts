import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type { SettingsState } from "../components/SettingsPanel";
import type { CardPatch } from "../preview/CardHandles";
import type { Selection } from "../selection";
import { MAX_TEXT_SIZE, usableTexts } from "./textLayer";
import { useTextLayouts } from "./useTextLayouts";

/**
 * What the window knows about its captions beyond the list itself: which
 * object is picked (shared by the panel and the preview), why the last Run
 * did not start, the two changes the preview makes to a caption, and every
 * caption laid out for a video of the shape `aspect`.
 */
export function useCaptions(state: SettingsState, setState: Dispatch<SetStateAction<SettingsState>>, aspect: number) {
  const [picked, select] = useState<Selection>(null);
  const [runNote, setRunNote] = useState<string | null>(null);
  // A sentence about a caption is stale once the captions change.
  useEffect(() => setRunNote(null), [state.texts]);
  // A caption or banner that is gone is not selected, whatever was picked before.
  const selection: Selection =
    picked?.kind === "banner" ? (state.banner ? picked : null)
    : picked?.kind === "text" ? (state.texts.some((x) => x.id === picked.id) ? picked : null)
    : null;

  /** A move or a resize made on the preview goes into that caption. */
  const change = (id: string, patch: CardPatch): void =>
    setState((s) => ({
      ...s,
      texts: s.texts.map((x) =>
        x.id === id ? { ...x, ...(patch.size !== undefined ? { size: patch.size } : {}), ...(patch.at ? { at: patch.at } : {}) } : x
      ),
    }));
  const remove = (id: string): void => setState((s) => ({ ...s, texts: s.texts.filter((x) => x.id !== id) }));

  const usable = useMemo(() => usableTexts(state.texts), [state.texts]);
  const layouts = useTextLayouts(usable, aspect);
  /** The caption that is open in the panel, and the largest size it can have. */
  const openId = selection?.kind === "text" ? selection.id : null;
  const openMaxSize = (openId === null ? undefined : layouts.get(openId)?.maxSize) ?? MAX_TEXT_SIZE;

  return { selection, select, runNote, setRunNote, change, remove, layouts, openId, openMaxSize };
}
