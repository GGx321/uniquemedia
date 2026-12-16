import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeAbortController, nativeResponse } from "../../../nativeGlobals";
import { assertSpace, assertWhole, cleanUpdates, fetchUpdateText, obtainInstaller, type UpdateFetch } from "./download";
import { STORE_ORIGIN, UPDATE_URLS, type UpdateOffer } from "./manifest";
import { UpdateError } from "./problem";
import { manifestOf, sha512Of } from "./testUpdate";

/** Over real HTTP: the store is a local server, reached through the same fetch options. */
const bytes = new Uint8Array(300_000).map((_, i) => (i * 7) % 251);
const manifest = manifestOf("0.11.1", bytes);
const offerOf = (version: string): UpdateOffer => ({ version, asset: manifestOf(version, bytes).mac });

let answer: (request: Request) => Response | Promise<Response>;
let requests = 0;
let server: ReturnType<typeof Bun.serve>;
let dir = "";
const happyDomAbortController = globalThis.AbortController;
beforeAll(() => {
  globalThis.AbortController = nativeAbortController; // Bun's fetch takes no other signal
  server = Bun.serve({ port: 0, fetch: (request) => { requests++; return answer(request); } });
});
afterAll(() => {
  globalThis.AbortController = happyDomAbortController;
  server.stop(true);
});
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-update-"));
  requests = 0;
  answer = () => new nativeResponse(bytes);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const viaServer: UpdateFetch = (url, init) => Bun.fetch(url.replace(STORE_ORIGIN, server.url.origin), init);

function obtain(over: { offer?: UpdateOffer; updatesDir?: string; signal?: AbortSignal; onProgress?: (f: number) => void; stallMs?: number } = {}) {
  return obtainInstaller({
    fetch: viaServer, offer: offerOf("0.11.1"), platform: "mac", updatesDir: dir, signal: new AbortController().signal, onProgress: () => {}, ...over,
  });
}
const problemOf = (p: Promise<unknown>): Promise<string> =>
  p.then(() => "none", (err: unknown) => (err instanceof UpdateError ? err.problem : `not an UpdateError: ${String(err)}`));

/** A body that sends `chunks` and then stays open until the client goes. */
const hanging = (...chunks: Uint8Array[]): Response =>
  new nativeResponse(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(chunk); } }));

test("the installer is saved as sent, under its version's name, and its progress is told", async () => {
  const seen: number[] = [];
  const path = await obtain({ onProgress: (f) => seen.push(f) });
  expect(path).toMatch(/0\.11\.1-[^/\\]+[/\\]uniquemedia-0\.11\.1\.dmg$/);
  expect(sha512Of(readFileSync(path))).toBe(manifest.mac.sha512);
  expect(seen.at(-1)).toBe(1);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
});

test("a file that ends early is refused and leaves nothing behind", async () => {
  answer = () => new nativeResponse(bytes.slice(0, -1));
  expect(await problemOf(obtain())).toBe("network");
  expect(readdirSync(dir)).toEqual([]);
});

test("a file longer than signed is cut off while it streams, not after", async () => {
  // Never ends by itself: only the size check can stop it.
  answer = () => hanging(bytes, new Uint8Array([1]));
  expect(await problemOf(obtain())).toBe("damaged");
  expect(readdirSync(dir)).toEqual([]);
});

test("a file of the right size with another content is refused and leaves nothing behind", async () => {
  const other = bytes.slice();
  other[1000] = (other[1000] ?? 0) ^ 1;
  answer = () => new nativeResponse(other);
  expect(await problemOf(obtain())).toBe("damaged");
  expect(readdirSync(dir)).toEqual([]);
});

test("an aborted download ends at once and leaves nothing behind", async () => {
  answer = () => hanging(bytes.slice(0, 1000));
  const abort = new AbortController();
  const running = problemOf(obtain({ signal: abort.signal, onProgress: () => abort.abort() }));
  expect(await running).toBe("network");
  expect(readdirSync(dir)).toEqual([]);
});

test("a download that stops moving is given up", async () => {
  answer = () => hanging(bytes.slice(0, 1000));
  expect(await problemOf(obtain({ stallMs: 50 }))).toBe("network");
  expect(readdirSync(dir)).toEqual([]);
});

test("a missing file, a redirect and an unreachable store are network problems, asked for once", async () => {
  answer = () => new nativeResponse("gone", { status: 404 });
  expect(await problemOf(obtain())).toBe("network");
  expect(requests).toBe(1);
  answer = (request) => (request.url.endsWith("/elsewhere") ? new nativeResponse(bytes) : nativeResponse.redirect(`${server.url.origin}/elsewhere`));
  expect(await problemOf(obtain())).toBe("network");
  const unreachable: UpdateFetch = async () => { throw new TypeError("fetch failed"); };
  expect(await problemOf(obtainInstaller({ fetch: unreachable, offer: offerOf("0.11.1"), platform: "mac", updatesDir: dir, signal: new AbortController().signal, onProgress: () => {} }))).toBe("network");
});

test("a file already downloaded and still whole is used again without a request", async () => {
  const first = await obtain();
  expect(await obtain()).toBe(first);
  expect(requests).toBe(1);
});

test("a downloaded file that changed on the disk is downloaded again", async () => {
  const first = await obtain();
  writeFileSync(first, bytes.slice().reverse());
  const second = await obtain();
  expect(requests).toBe(2);
  expect(sha512Of(readFileSync(second))).toBe(manifest.mac.sha512);
});

test("a new version's download replaces the older one's files", async () => {
  await obtain();
  await obtain({ offer: offerOf("0.11.2") });
  expect(readdirSync(dir).every((name) => name.startsWith("0.11.2-"))).toBe(true);
});

test("at start a finished download of a newer version stays; the installed one's, an older one's and an unfinished one go", async () => {
  const newer = await obtain();
  for (const name of ["0.11.0-aaaaaa", "0.10.0-bbbbbb", "0.12.0-cccccc"]) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, name.startsWith("0.12") ? "uniquemedia-0.12.0.dmg.part" : `uniquemedia-${name.slice(0, 6)}.dmg`), "x");
  }
  await cleanUpdates(dir, "0.11.0", console.error);
  expect(readdirSync(dir)).toHaveLength(1);
  expect(existsSync(newer)).toBe(true);
  await cleanUpdates(dir, "0.11.1", console.error);
  expect(readdirSync(dir)).toEqual([]);
  await cleanUpdates(join(dir, "missing"), "0.11.1", console.error); // a first start has no folder
});

test("neither the cleaning nor a download touches what the app did not make, nor goes through a link", async () => {
  const theirs = join(dir, "Documents");
  mkdirSync(join(theirs, "0.10.0-aaaaaa"), { recursive: true }); // named like ours, in a folder that is not
  writeFileSync(join(theirs, "0.10.0-aaaaaa", "taxes.txt"), "2025");
  const updates = join(dir, "updates");
  const kept = () => readFileSync(join(theirs, "0.10.0-aaaaaa", "taxes.txt"), "utf8") === "2025";

  symlinkSync(theirs, updates);
  await cleanUpdates(updates, "0.11.0", console.error);
  expect(kept()).toBe(true);
  const path = await obtain({ updatesDir: updates }); // the link gives way to a folder of our own
  expect(kept()).toBe(true);
  expect(lstatSync(updates).isDirectory()).toBe(true);
  expect(existsSync(path)).toBe(true);

  symlinkSync(join(theirs, "0.10.0-aaaaaa"), join(updates, "0.10.0-dddddd"));
  mkdirSync(join(updates, "my notes"));
  await cleanUpdates(updates, "0.11.0", console.error);
  await obtain({ updatesDir: updates, offer: offerOf("0.11.2") });
  expect(kept()).toBe(true);
  expect(readdirSync(updates)).toContain("my notes");
  expect(readdirSync(updates)).toContain("0.10.0-dddddd"); // not even the link, though it is named like ours
});

test("a file swapped after it was checked is refused and removed, by its content, its length or as a link", async () => {
  const path = await obtain();
  await assertWhole(path, manifest.mac);
  const swaps: (() => void)[] = [
    () => writeFileSync(path, bytes.slice().reverse()),
    () => writeFileSync(path, bytes.slice(1)),
    () => { writeFileSync(`${path}.real`, bytes); rmSync(path); symlinkSync(`${path}.real`, path); },
    () => renameSync(path, `${path}.away`),
  ];
  for (const swap of swaps) {
    writeFileSync(path, bytes);
    swap();
    expect(await problemOf(assertWhole(path, manifest.mac))).toBe("damaged");
    expect(existsSync(path)).toBe(false);
  }
});

test("too little disk space is told before the work starts", async () => {
  await assertSpace(dir, 1);
  expect(await problemOf(assertSpace(dir, Number.MAX_SAFE_INTEGER))).toBe("space");
});

test("update.json is read whole, and one that is too long or never ends is given up", async () => {
  answer = () => new nativeResponse("{}");
  expect(await fetchUpdateText(viaServer, UPDATE_URLS[1])).toBe("{}");
  answer = () => hanging(new Uint8Array(200_000));
  expect(await problemOf(fetchUpdateText(viaServer, UPDATE_URLS[1]))).toBe("damaged");
  answer = () => hanging(new Uint8Array(10));
  expect(await problemOf(fetchUpdateText(viaServer, UPDATE_URLS[1], undefined, 50))).toBe("network");
});

test("no update.json in the store is an answer, a store that fails is not", async () => {
  answer = () => new nativeResponse("none yet", { status: 404 });
  expect(await fetchUpdateText(viaServer, UPDATE_URLS[1])).toBeNull();
  answer = () => new nativeResponse("", { status: 503 });
  expect(await problemOf(fetchUpdateText(viaServer, UPDATE_URLS[1]))).toBe("network");
});

test("reading update.json ends at once when it is stopped, even if the answer never comes", async () => {
  const silent: UpdateFetch = () => new Promise(() => {});
  const abort = new AbortController();
  const running = problemOf(fetchUpdateText(silent, UPDATE_URLS[1], abort.signal));
  abort.abort();
  expect(await running).toBe("network");
});
