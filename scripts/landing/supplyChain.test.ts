import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";

// Stage 3 whole-slice review M3: the upload step holds BLOB_READ_WRITE_TOKEN and imports @vercel/blob, so everything that package pulls in runs with the
// token. The dependency tree is therefore committed (a lockfile of its own, installed frozen) and the workflow's actions are pinned to commits, so a new
// release of a transitive package or a moved action tag cannot reach the token.

const here = (name: string): string => new URL(name, import.meta.url).pathname;
const workflow = readFileSync(here("../../.github/workflows/landing-downloads.yml"), "utf8");
const pkg: unknown = existsSync(here("./package.json")) ? JSON.parse(readFileSync(here("./package.json"), "utf8")) : null;
const rootPkg: unknown = JSON.parse(readFileSync(here("../../package.json"), "utf8"));

function dependencyOf(manifest: unknown, section: "dependencies" | "devDependencies", name: string): string | undefined {
  if (typeof manifest !== "object" || manifest === null) return undefined;
  const deps: unknown = Reflect.get(manifest, section);
  if (typeof deps !== "object" || deps === null) return undefined;
  const version: unknown = Reflect.get(deps, name);
  return typeof version === "string" ? version : undefined;
}

describe("the uploader's own dependency tree", () => {
  test("scripts/landing has a package.json that pins @vercel/blob to an exact version", () => {
    expect(dependencyOf(pkg, "dependencies", "@vercel/blob")).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("the pin is the version the repository's root already uses, so the two do not drift", () => {
    expect(dependencyOf(pkg, "dependencies", "@vercel/blob")).toBe(dependencyOf(rootPkg, "devDependencies", "@vercel/blob"));
  });

  test("a bun.lock is committed beside it and resolves that exact version", () => {
    expect(existsSync(here("./bun.lock"))).toBe(true);
    const lock = readFileSync(here("./bun.lock"), "utf8");
    const version = dependencyOf(pkg, "dependencies", "@vercel/blob") ?? "";
    expect(lock).toContain(`"@vercel/blob@${version}"`);
  });
});

describe("landing-downloads.yml", () => {
  test("installs from the lockfile, frozen, with install scripts off, in the landing folder", () => {
    expect(workflow).toMatch(/working-directory: scripts\/landing/);
    expect(workflow).toContain("bun install --frozen-lockfile --ignore-scripts");
  });

  test("never resolves a dependency afresh: no `bun add`, no `bun install` without the frozen lockfile", () => {
    expect(workflow).not.toMatch(/\bbun add\b/);
    const installs = workflow.split("\n").filter((line) => /\bbun install\b/.test(line) && !line.trimStart().startsWith("#"));
    expect(installs.length).toBeGreaterThan(0);
    for (const line of installs) expect(line).toContain("--frozen-lockfile");
  });

  test("runs the uploader from the folder whose node_modules the frozen install made", () => {
    expect(workflow).toMatch(/bun scripts\/landing\/upload\.ts/);
    expect(workflow).not.toMatch(/RUNNER_TEMP\/uploader/);
  });

  test("the Blob token and the update key are handed to exactly one step, the same one", () => {
    const steps = workflow.split(/\n      - /);
    for (const secret of ["BLOB_READ_WRITE_TOKEN", "UPDATE_SIGNING_KEY"]) {
      const holders = steps.filter((step) => step.includes(`secrets.${secret}`));
      expect(holders).toHaveLength(1);
      expect(holders[0]).toContain(`${secret}: \${{ secrets.${secret} }}`);
      expect(holders[0]).toContain("bun scripts/landing/upload.ts");
    }
  });

  test("no other workflow reads the update key", () => {
    const folder = here("../../.github/workflows/");
    const readers = readdirSync(folder).filter((name) => readFileSync(`${folder}${name}`, "utf8").includes("UPDATE_SIGNING_KEY"));
    expect(readers).toEqual(["landing-downloads.yml"]);
  });
});

// build.yml makes the installers that update.json then vouches for: what runs there ends up behind our signature.
describe.each(["build.yml", "landing-downloads.yml"])("%s", (name) => {
  const text = readFileSync(here(`../../.github/workflows/${name}`), "utf8");

  test("every `uses:` is pinned to a full 40-character commit SHA, with its tag in a comment", () => {
    const uses = text.split("\n").filter((line) => /^\s*-?\s*uses:/.test(line));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40}\s+# v\d+(\.\d+){0,2}\s*$/);
  });

  test("every `bun install` keeps to the lockfile", () => {
    for (const line of text.split("\n").filter((l) => /run: .*\bbun install\b/.test(l))) expect(line).toContain("--frozen-lockfile");
  });

  test("every job has a time limit, so that a step that hangs does not hold a release for six hours", () => {
    const workflow: unknown = Bun.YAML.parse(text);
    const jobs: unknown = typeof workflow === "object" && workflow !== null ? Reflect.get(workflow, "jobs") : null;
    const list = Object.entries(typeof jobs === "object" && jobs !== null ? jobs : {});
    expect(list.length).toBeGreaterThan(0);
    for (const [job, body] of list) expect(Number(Reflect.get(Object(body), "timeout-minutes")), job).toBeGreaterThan(0);
  });
});
