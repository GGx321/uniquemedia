export function basename(p: string): string {
  return p.split(/[\\/]/).pop() ?? p;
}

/** `list` with the paths of `more` it does not hold yet, in the order they
 *  came. Dropping a file twice, or picking a folder again, adds nothing. */
export function appendNew(list: readonly string[], more: readonly string[]): string[] {
  const seen = new Set(list);
  const next = list.slice();
  for (const p of more) {
    if (seen.has(p)) continue;
    seen.add(p);
    next.push(p);
  }
  return next;
}

/** What was typed into a seconds field: a comma or a dot in either language, never negative.
 *  Null while it is not a number yet (empty, a lone separator). */
export function parseSec(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "" || !/^\d*\.?\d*$/.test(t) || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** A name split before its extension, so a long one loses the middle of its
 *  stem to the ellipsis and keeps the `.mov` / `.jpg` that tells the kind. */
export function splitName(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: "" };
}

const SHORT_NAME_LENGTH = 32;
const SHORT_NAME_TAIL = 14;

/** A name on one short line: the middle goes, the start and the end (the kind,
 *  a copy's number) stay. Downloaded clips have names of a hundred letters. */
export function shortName(name: string): string {
  const chars = Array.from(name); // whole characters: an emoji is two units of a string
  if (chars.length <= SHORT_NAME_LENGTH) return name;
  return `${chars.slice(0, SHORT_NAME_LENGTH - SHORT_NAME_TAIL - 1).join("")}…${chars.slice(-SHORT_NAME_TAIL).join("")}`;
}
