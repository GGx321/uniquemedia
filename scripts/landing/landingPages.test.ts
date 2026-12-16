import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// The site is two hand-written pages, Russian at / and English at /en/, over one stylesheet and one script. Nothing builds them, so nothing but this
// keeps them in step: a section added to one page and forgotten in the other would ship unnoticed.

const root = new URL("../../landing/", import.meta.url).pathname;
const read = (name: string): string => readFileSync(join(root, name), "utf8");
const ru = read("index.html");
const en = read("en/index.html");

/** The page without what is allowed to differ: inline scripts (the first-visit redirect is on the Russian page only) and every text. */
function skeleton(html: string): string[] {
  const body = html.replace(/<script>[\s\S]*?<\/script>/g, "");
  return [...body.matchAll(/<([a-z][a-z0-9]*)\b([^>]*)>/g)].map(([, tag, attrs]) => {
    const id = /\bid="([^"]*)"/.exec(attrs)?.[1];
    const cls = /\bclass="([^"]*)"/.exec(attrs)?.[1];
    return `${tag}${id ? `#${id}` : ""}${cls ? `.${cls.replace(/\s+/g, ".")}` : ""}`;
  });
}

const count = (html: string, pattern: RegExp): number => [...html.matchAll(pattern)].length;

/** Every file of the site a page names: src, href, poster and each entry of a srcset. */
function localFiles(html: string): string[] {
  const single = [...html.matchAll(/\b(?:src|href|poster)="(\/[^"/][^"]*|\/)"/g)].map((m) => m[1]);
  const sets = [...html.matchAll(/\bsrcset="([^"]*)"/g)].flatMap((m) => m[1].split(",").map((entry) => entry.trim().split(/\s+/)[0]));
  return [...new Set([...single, ...sets])].map((path) => path.split(/[?#]/)[0]);
}

function onDisk(path: string): boolean {
  const file = join(root, path);
  if (!existsSync(file)) return false;
  return statSync(file).isDirectory() ? existsSync(join(file, "index.html")) : true;
}

describe("the two language pages", () => {
  test("have the same skeleton: tags, ids and classes in the same order", () => {
    expect(skeleton(en)).toEqual(skeleton(ru));
  });

  test("have the same sections, pictures and steps", () => {
    for (const pattern of [/<section\b/g, /<img\b/g, /<source\b/g, /<video\b/g, /class="step\b/g, /<h2\b/g]) {
      expect(count(ru, pattern)).toBeGreaterThan(0);
      expect(count(en, pattern)).toBe(count(ru, pattern));
    }
  });

  test("load the same stylesheet and the same script", () => {
    const shared = (html: string): string[] => [...html.matchAll(/<(?:link rel="stylesheet" href|script src)="([^"]+)"/g)].map((m) => m[1]);
    expect(shared(ru)).toEqual(["/assets/site.css", "/assets/site.js"]);
    expect(shared(en)).toEqual(shared(ru));
  });

  test("name only local files that exist", () => {
    for (const html of [ru, en]) {
      const files = localFiles(html);
      expect(files.length).toBeGreaterThan(10);
      expect(files.filter((path) => !onDisk(path))).toEqual([]);
    }
  });

  test("point at each other, and only the Russian one sends a first-time visitor away", () => {
    const alternates = (html: string): string[] => [...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(alternates(ru)).toEqual([
      "ru https://uniquemedia.asmlk.dev/",
      "en https://uniquemedia.asmlk.dev/en/",
      "x-default https://uniquemedia.asmlk.dev/en/",
    ]);
    expect(alternates(en)).toEqual(alternates(ru));
    expect(ru).toContain('<link rel="canonical" href="https://uniquemedia.asmlk.dev/" />');
    expect(en).toContain('<link rel="canonical" href="https://uniquemedia.asmlk.dev/en/" />');
    expect(ru).toContain('location.replace("/en/"');
    expect(en).not.toContain("location.replace");
  });

  test("the English one holds no Cyrillic outside the language switch", () => {
    const withoutSwitch = en.replace(/<span class="lang"[\s\S]*?<\/span>/, "");
    expect(withoutSwitch).not.toBe(en);
    expect(withoutSwitch.match(/[Ѐ-ӿ]+/g) ?? []).toEqual([]);
    // And the Russian one is Russian: the check above would pass on an empty page.
    expect(ru).toMatch(/[Ѐ-ӿ]{5}/);
  });

  test("neither they nor what they load mention Studio or the repository's host", () => {
    for (const text of [ru, en, read("assets/site.css"), read("assets/site.js")]) {
      expect(text.toLowerCase()).not.toContain("studio");
      expect(text.toLowerCase()).not.toContain("github");
    }
  });
});
