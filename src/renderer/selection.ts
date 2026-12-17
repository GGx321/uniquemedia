/** What is picked in the window: the banner or one caption, shown by the
 *  panel and by the frame round it on the preview. */
export type Selection = { kind: "banner" } | { kind: "text"; id: string } | null;

export const textSelected = (s: Selection, id: string): boolean => s?.kind === "text" && s.id === id;
