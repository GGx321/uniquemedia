import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

// A text typed straight into the code is read in one language only. Every text
// the user sees lives in the catalogues; Russian lives in `src/i18n/ru*.ts`.
const ROOT = join(import.meta.dir, "..", "..");
const CYRILLIC = /[А-Яа-яЁё]/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Cyrillic in literals and JSX text; comments are not looked at. */
export function cyrillicLiterals(path: string, text: string): string[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const literal =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node) || ts.isIdentifier(node);
    if (literal && CYRILLIC.test(node.getText(file))) found.push(node.getText(file).trim());
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

test("no Cyrillic text in src/ and electron/ outside the Russian catalogue", () => {
  const offenders: string[] = [];
  for (const dir of ["src", "electron"]) {
    for (const path of sourceFiles(join(ROOT, dir))) {
      const rel = relative(ROOT, path);
      if (/^src\/i18n\/ru[.\w]*\.ts$/.test(rel)) continue;
      for (const hit of cyrillicLiterals(path, readFileSync(path, "utf8"))) offenders.push(`${rel}: ${hit}`);
    }
  }
  expect(offenders).toEqual([]);
});

test("the guard sees a Russian string and ignores a Russian comment", () => {
  expect(cyrillicLiterals("a.ts", 'const a = "Привет";')).toHaveLength(1);
  expect(cyrillicLiterals("a.tsx", "const a = <b>Привет</b>;")).toHaveLength(1);
  expect(cyrillicLiterals("a.ts", "// Привет\n/** «Привет» */\nconst a = 1;")).toEqual([]);
});
