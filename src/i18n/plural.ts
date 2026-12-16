/** Russian plural forms: «1 файл», «2 файла», «5 файлов». */
export function pluralRu(n: number, one: string, few: string, many: string): string {
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** English plural forms: one for exactly 1, other for everything else. */
export function pluralEn(n: number, one: string, other: string): string {
  return n === 1 ? one : other;
}
