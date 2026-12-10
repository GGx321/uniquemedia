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
