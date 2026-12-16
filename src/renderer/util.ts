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

/** Seconds as the UI writes them: one decimal at most, a comma. */
export function formatSec(n: number): string {
  return String(Math.round(n * 10) / 10).replace(".", ",");
}

/** What was typed into a seconds field: a comma or a dot, never negative.
 *  Null while it is not a number yet (empty, a lone separator). */
export function parseSec(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "" || !/^\d*\.?\d*$/.test(t) || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** «1 файл», «2 файла», «5 файлов». */
export function plural(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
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
  if (name.length <= SHORT_NAME_LENGTH) return name;
  return `${name.slice(0, SHORT_NAME_LENGTH - SHORT_NAME_TAIL - 1)}…${name.slice(-SHORT_NAME_TAIL)}`;
}
