/** The ten caption fonts: all have Cyrillic and all are OFL. The names are
 *  shown as they are in both languages. */
export const TEXT_FONT_KEYS = [
  "montserrat",
  "inter",
  "oswald",
  "unbounded",
  "playfair",
  "caveat",
  "comfortaa",
  "lobster",
  "ptmono",
  "russo",
] as const;
export type TextFontKey = (typeof TEXT_FONT_KEYS)[number];

export interface TextFont {
  key: TextFontKey;
  /** What the panel shows. */
  name: string;
  family: string;
  weight: number;
}

export const TEXT_FONTS: readonly TextFont[] = [
  { key: "montserrat", name: "Montserrat", family: "Montserrat Variable", weight: 800 },
  { key: "inter", name: "Inter", family: "Inter Variable", weight: 700 },
  { key: "oswald", name: "Oswald", family: "Oswald Variable", weight: 600 },
  { key: "unbounded", name: "Unbounded", family: "Unbounded Variable", weight: 700 },
  { key: "playfair", name: "Playfair Display", family: "Playfair Display Variable", weight: 700 },
  { key: "caveat", name: "Caveat", family: "Caveat Variable", weight: 700 },
  { key: "comfortaa", name: "Comfortaa", family: "Comfortaa Variable", weight: 700 },
  { key: "lobster", name: "Lobster", family: "Lobster", weight: 400 },
  { key: "ptmono", name: "PT Mono", family: "PT Mono", weight: 400 },
  { key: "russo", name: "Russo One", family: "Russo One", weight: 400 },
];

const EMOJI_STACK = '"Apple Color Emoji", "Segoe UI Emoji", sans-serif';

export const fontOf = (key: TextFontKey): TextFont => {
  const f = TEXT_FONTS.find((x) => x.key === key);
  if (!f) throw new Error(`Unknown caption font: ${key}`);
  return f;
};

/** The canvas's `font` for a face at `px`: the family, then the emoji faces. */
export function fontShorthand(key: TextFontKey, px: number): string {
  const f = fontOf(key);
  return `${f.weight} ${px}px "${f.family}", ${EMOJI_STACK}`;
}

/** The same face as CSS for the panel, which sizes it itself. */
export function fontStyle(key: TextFontKey): { fontFamily: string; fontWeight: number } {
  const f = fontOf(key);
  return { fontFamily: `"${f.family}", ${EMOJI_STACK}`, fontWeight: f.weight };
}
