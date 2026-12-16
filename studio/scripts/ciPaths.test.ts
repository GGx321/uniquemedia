import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { useNativeGlobals } from "../testing/nativeGlobals";
useNativeGlobals();

/**
 * A push to main runs the studio workflow only when one of its `paths` changed. Studio is built on a few modules of the
 * uniquifier, named there one by one: the whole of src/ ran this suite, on all five macOS jobs the free plan has, for
 * every uniquifier release. This test keeps that list honest when Studio starts to import another module.
 */
const ROOT = resolve(import.meta.dir, "..", "..");
const SPECIFIER = /(?:\bfrom|\bimport)\s*\(?\s*["'](\.[^"']+)["']/g;
const posix = (path: string): string => relative(ROOT, path).split(sep).join("/");

/** The repo's source files `file` imports, types included: a changed type breaks the typecheck. */
async function importsOf(file: string): Promise<string[]> {
  const code = await readFile(file, "utf8");
  return [...code.matchAll(SPECIFIER)].flatMap(([, specifier]) => {
    const base = resolve(dirname(file), specifier);
    const found = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find((p) => /\.tsx?$/.test(p) && existsSync(p));
    return found === undefined ? [] : [found];
  });
}

/** Every file outside studio/ that Studio imports, directly or through another such file. */
async function outsideStudio(): Promise<string[]> {
  const entries = [...new Bun.Glob("studio/**/*.{ts,tsx}").scanSync({ cwd: ROOT })].filter((p) => !p.includes("node_modules"));
  const queue = [...entries, "electron.studio.vite.config.ts"].map((p) => join(ROOT, p));
  const seen = new Set(queue);
  for (const file of queue) {
    for (const next of await importsOf(file)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen].map(posix).filter((p) => !p.startsWith("studio/")).sort();
}

test("the studio workflow runs when any file Studio is built from changes", async () => {
  const parsed = Bun.YAML.parse(await readFile(join(ROOT, ".github", "workflows", "studio.yml"), "utf8")) as {
    on: { push: { paths: string[] } };
  };
  const globs = parsed.on.push.paths.map((p) => new Bun.Glob(p));
  const used = await outsideStudio();
  expect(used).toContain("src/core/pdq/pdq.ts");
  expect(used.filter((file) => !globs.some((g) => g.match(file)))).toEqual([]);
});
