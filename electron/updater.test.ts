import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { nativeResponse } from "../nativeGlobals";
import { assertWhole, type UpdateFetch } from "../src/node/update/download";
import type { UpdateInstaller } from "../src/node/update/installer";
import { InPlaceRefused } from "../src/node/update/macInstall";
import { UPDATE_URLS, type UpdateManifest } from "../src/node/update/manifest";
import { UpdateError } from "../src/node/update/problem";
import { envelopeOf, makeKeys, manifestOf } from "../src/node/update/testUpdate";
import { createBatchSlot, type BatchSlot } from "./batchSlot";
import type { UpdateState } from "./ipc";
import { createUpdater, type UpdaterDeps } from "./updater";

/** The updater over the real download and the real batch slot; the store and
 *  the last step (the system's own) are stood in for. */
const { privateKey, publicKey } = makeKeys();
const bytes = new Uint8Array(50_000).fill(7);

let dir = "";
let log: string[] = [];
let states: UpdateState[] = [];
let requests: string[] = [];
/** What the store serves: update.json's text, and the body of any installer. */
let store: { update: () => string | number; installer: () => Response };
/** What our own domain answers; by default it passes the store's answer on. */
let site: () => string | number;
let slot: BatchSlot;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-updater-"));
  log = [];
  states = [];
  requests = [];
  slot = createBatchSlot();
  site = () => store.update();
  store = { update: () => envelopeOf(manifestOf("0.11.1", bytes), privateKey), installer: () => new nativeResponse(bytes) };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A look for a newer version asks both addresses. */
const BOTH = ["update.json", "update.json from the store"];

const fetchStore: UpdateFetch = async (url) => {
  const [own, direct] = UPDATE_URLS;
  requests.push(url === own ? "update.json" : url === direct ? "update.json from the store" : (url.split("/").at(-1) ?? ""));
  if (url !== own && url !== direct) return store.installer();
  const update = url === own ? site() : store.update();
  return typeof update === "number" ? new nativeResponse("", { status: update }) : new nativeResponse(update);
};

const installer: UpdateInstaller = {
  prepare: async (file, version) => {
    log.push(`prepare ${version} ${readFileSync(file).byteLength}`);
    return { commit: () => { log.push("commit"); }, discard: async () => { log.push("discard"); } };
  },
};

function make(over: Partial<UpdaterDeps> = {}) {
  return createUpdater({
    currentVersion: "0.11.0", systemVersion: "15.1", platform: "mac", updatesDir: dir, fetch: fetchStore, batch: slot, installer,
    openFile: async (path) => { log.push(`open ${basename(path)}`); },
    send: (state) => { states.push(state); },
    quit: () => { log.push("quit"); },
    log: () => {},
    publicKey,
    ...over,
  });
}
const kinds = (): string[] => states.map((s) => s.kind).filter((kind, i, all) => kind !== all[i - 1]);
const until = async (met: () => boolean) => { for (let i = 0; i < 200 && !met(); i++) await Bun.sleep(5); expect(met()).toBe(true); };
let finishAll = () => {};
/** A batch that runs until `finish` is called. */
function batch() {
  let finish = () => {};
  const done = slot.run(() => new Promise<void>((resolve) => { finish = resolve; }));
  finishAll = () => finish();
  return { finish: () => finish(), done };
}

test("a newer version is offered, and nothing is downloaded before the press", async () => {
  const updater = make();
  await updater.check();
  expect(updater.state()).toEqual({ kind: "available", version: "0.11.1" });
  expect(states).toEqual([{ kind: "available", version: "0.11.1" }]);
  expect(requests).toEqual(BOTH);
});

test("the same version, a store that does not answer and a foreign signature all stay silent", async () => {
  const answers = [envelopeOf(manifestOf("0.11.0"), privateKey), 404, envelopeOf(manifestOf("0.11.1"), makeKeys().privateKey), "<html>"];
  for (const answer of answers) {
    store.update = () => answer;
    const updater = make();
    await updater.check();
    expect(updater.state()).toEqual({ kind: "none" });
  }
  expect(states).toEqual([]);
});

test("the newest version that either address has decides, whatever the other one answers", async () => {
  const bad = [404, 500, "<html>", envelopeOf(manifestOf("0.11.9"), makeKeys().privateKey), envelopeOf(manifestOf("0.11.0"), privateKey)];
  const good = envelopeOf(manifestOf("0.11.1", bytes), privateKey);
  for (const answer of bad) {
    for (const [own, direct] of [[answer, good], [good, answer]] as const) {
      site = () => own;
      store.update = () => direct;
      const updater = make();
      await updater.check();
      expect(updater.state()).toEqual({ kind: "available", version: "0.11.1" });
    }
  }
});

test("a version counts as taken back only when nobody has it, not when one address is gone and the other is down", async () => {
  const updater = make();
  await updater.check();
  site = () => 404;
  store.update = () => 503;
  await updater.install();
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("Later pressed while the downloaded file is being checked ends it, though a batch runs", async () => {
  // Big enough for the check to still be going when the press comes.
  const big = new Uint8Array(96 * 1024 * 1024);
  store = { update: () => envelopeOf(manifestOf("0.11.1", big), privateKey), installer: () => new nativeResponse(big) };
  const updater = make({ send: (state) => {
    states.push(state);
    if (state.kind !== "downloading" || state.percent !== 100) return;
    batch();
    setTimeout(() => updater.later(), 10);
  } });
  await updater.check();
  await updater.install();
  expect(updater.state()).toEqual({ kind: "none" });
  expect(log).toEqual([]);
  finishAll();
});

test("the press downloads, installs and quits, in that order", async () => {
  const updater = make();
  await updater.check();
  await updater.install();
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
  expect(kinds()).toEqual(["available", "downloading", "installing"]);
  expect(states.filter((s) => s.kind === "downloading").at(-1)).toEqual({ kind: "downloading", version: "0.11.1", percent: 100 });
});

test("pressed while a batch runs, it waits and then goes on by itself", async () => {
  const updater = make();
  await updater.check();
  const running = batch();
  const done = updater.install();
  await Bun.sleep(20);
  expect(updater.state()).toEqual({ kind: "waiting", version: "0.11.1" });
  expect(requests).toEqual(BOTH);
  running.finish();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("a batch started while it prepares is never cut short, and what was prepared before the wait is not used after it", async () => {
  let running: ReturnType<typeof batch> | null = null;
  const updater = make({
    installer: { prepare: async (...args) => { running ??= batch(); return installer.prepare(...args); } },
  });
  await updater.check();
  const done = updater.install();
  await until(() => updater.state().kind === "waiting");
  expect(log).toEqual(["prepare 0.11.1 50000", "discard"]);
  running!.finish();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "discard", "prepare 0.11.1 50000", "commit", "quit"]);
});

test("no batch starts between the swap and the end of the app, and one can after a swap that failed", async () => {
  let ran = 0;
  const work = async () => { ran++; };
  const updater = make({ quit: () => { void slot.run(work); } });
  await updater.check();
  await updater.install();
  await slot.run(work);
  expect(ran).toBe(0);

  slot = createBatchSlot();
  const failing = make({ installer: { prepare: async () => ({ commit: () => { throw new UpdateError("install", "no"); }, discard: async () => {} }) } });
  await failing.check();
  await failing.install();
  await slot.run(work);
  expect(ran).toBe(1);
});

/** The folder's one downloaded file, changed by somebody else. */
function swapFile() {
  const folder = join(dir, readdirSync(dir)[0] ?? "");
  writeFileSync(join(folder, readdirSync(folder)[0] ?? ""), bytes.slice().fill(8));
}

test("a file swapped while the update waits for a batch is neither installed nor opened for the user", async () => {
  const refusing: UpdateInstaller = { prepare: async () => { swapFile(); throw new InPlaceRefused("EPERM"); } };
  const checking: UpdateInstaller = {
    prepare: async (file, version, signal, asset) => { await assertWhole(file, asset); return installer.prepare(file, version, signal, asset); },
  };
  const inPlace = make({ installer: checking });
  store.installer = () => { void batch(); return new nativeResponse(bytes); };
  await inPlace.check();
  const done = inPlace.install();
  await until(() => inPlace.state().kind === "waiting");
  swapFile();
  slot = createBatchSlot();
  finishAll();
  await done;
  expect(inPlace.state()).toEqual({ kind: "failed", version: "0.11.1", problem: "damaged" });

  store.installer = () => new nativeResponse(bytes);
  const byHand = make({ installer: refusing });
  await byHand.check();
  await byHand.install();
  expect(byHand.state()).toEqual({ kind: "failed", version: "0.11.1", problem: "damaged" });
  expect(log).toEqual([]);
});

test("with files in the list it says it is ready and restarts only on one more press", async () => {
  const updater = make();
  updater.setListOpen(true);
  await updater.check();
  const done = updater.install();
  await until(() => updater.state().kind === "ready");
  updater.setListOpen(false); // emptied to start over, not to be restarted on
  await Bun.sleep(20);
  expect(updater.state()).toEqual({ kind: "ready", version: "0.11.1" });
  expect(log).toEqual([]);
  await updater.install();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("files added while it prepares are asked about too, and Later leaves everything as it is", async () => {
  const updater = make({
    installer: { prepare: async (...args) => { updater.setListOpen(true); return installer.prepare(...args); } },
  });
  await updater.check();
  const done = updater.install();
  await until(() => updater.state().kind === "ready");
  updater.later();
  await done;
  expect(updater.state()).toEqual({ kind: "none" });
  expect(log).toEqual(["prepare 0.11.1 50000", "discard"]);
});

test("Later hides the offer for good: the next checks do not bring it back", async () => {
  const updater = make();
  await updater.check();
  updater.later();
  expect(updater.state()).toEqual({ kind: "none" });
  await updater.check();
  expect(updater.state()).toEqual({ kind: "none" });
  expect(requests).toEqual(BOTH);
});

test("Later stops an update that waits: the prepared copy is thrown away and nothing is replaced", async () => {
  const updater = make({
    installer: { prepare: async (...args) => { batch(); return installer.prepare(...args); } },
  });
  await updater.check();
  const done = updater.install();
  await until(() => updater.state().kind === "waiting");
  updater.later();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "discard"]);
  expect(updater.state()).toEqual({ kind: "none" });
});

test("quitting during a download stops it and leaves no part of the file", async () => {
  store.installer = () => new nativeResponse(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 10)); } }));
  const updater = make();
  await updater.check();
  void updater.install();
  await until(() => states.some((s) => s.kind === "downloading") && readdirSync(dir).length > 0);
  await updater.close();
  expect(readdirSync(dir)).toEqual([]);
  expect(log).toEqual([]);
});

test("a failed download is told with its code and can be asked for again", async () => {
  store.installer = () => new nativeResponse("", { status: 503 });
  const updater = make();
  await updater.check();
  await updater.install();
  expect(updater.state()).toEqual({ kind: "failed", version: "0.11.1", problem: "network" });
  expect(log).toEqual([]);
  store.installer = () => new nativeResponse(bytes);
  await updater.install();
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("after a failed install the next try uses the file it already has", async () => {
  let fail = true;
  const updater = make({
    installer: {
      prepare: async (...args) => {
        const ready = await installer.prepare(...args);
        return { ...ready, commit: () => { if (fail) throw new UpdateError("install", "no"); ready.commit(); } };
      },
    },
  });
  await updater.check();
  await updater.install();
  expect(updater.state()).toEqual({ kind: "failed", version: "0.11.1", problem: "install" });
  expect(log).not.toContain("quit");
  fail = false;
  await updater.install();
  expect(log.slice(-2)).toEqual(["commit", "quit"]);
  expect(requests.filter((r) => !BOTH.includes(r))).toHaveLength(1);
});

test("when the app may not replace itself the checked image is opened, whether it shows early or at the last step", async () => {
  const refuse = () => { throw new InPlaceRefused("EPERM"); };
  const early: UpdateInstaller = { prepare: async () => refuse() };
  const late: UpdateInstaller = { prepare: async () => ({ commit: refuse, discard: async () => {} }) };
  for (const refusing of [early, late]) {
    log = [];
    const updater = make({ installer: refusing });
    await updater.check();
    await updater.install();
    expect(updater.state()).toEqual({ kind: "manual", version: "0.11.1" });
    expect(log).toEqual(["open uniquemedia-0.11.1.dmg"]);
  }
});

test("a second press while one is under way starts nothing", async () => {
  const updater = make();
  await updater.check();
  await Promise.all([updater.install(), updater.install()]);
  await updater.install(); // and none after the app was told to quit
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("the press asks the store again and takes the version that is out by then", async () => {
  const updater = make();
  await updater.check();
  store.update = () => envelopeOf(manifestOf("0.11.2", bytes), privateKey);
  await updater.install();
  expect(log[0]).toBe("prepare 0.11.2 50000");
});

test("a version taken back between the offer and the press hides the strip; one the store cannot be asked about is installed", async () => {
  for (const answer of [envelopeOf(manifestOf("0.11.0"), privateKey), 404]) {
    const updater = make();
    await updater.check();
    const offer = store.update;
    store.update = () => answer;
    requests = [];
    await updater.install();
    expect(updater.state()).toEqual({ kind: "none" });
    expect(requests.filter((r) => !r.startsWith("update.json"))).toEqual([]); // no installer
    store.update = offer;
  }
  const updater = make();
  await updater.check();
  store.update = () => 503;
  await updater.install();
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("an answer that is not the store's stops the press before any download", async () => {
  const updater = make();
  await updater.check();
  store.update = () => "<html>sign in to this network</html>";
  requests = [];
  await updater.install();
  expect(updater.state()).toEqual({ kind: "failed", version: "0.11.1", problem: "network" });
  expect(requests.filter((r) => !r.startsWith("update.json"))).toEqual([]); // no installer
});

test("Later and the quit do not wait for a store that never answers", async () => {
  let hang = false;
  const updater = make({ fetch: (url, init) => (hang ? new Promise(() => {}) : fetchStore(url, init)) });
  await updater.check();
  hang = true;
  const done = updater.install();
  await Bun.sleep(10);
  const started = Date.now();
  updater.later();
  await updater.close();
  await done;
  expect(Date.now() - started).toBeLessThan(1000);
  expect(updater.state()).toEqual({ kind: "none" });
});

/** The manifest of 0.11.1 with optional fields. */
const offering = (over: (m: UpdateManifest) => Partial<UpdateManifest>) => {
  const manifest = manifestOf("0.11.1", bytes);
  store.update = () => envelopeOf({ ...manifest, ...over(manifest) }, privateKey);
};

test("a version this system cannot start is never offered", async () => {
  offering(({ mac }) => ({ mac: { ...mac, minSystem: "16.0" } }));
  const updater = make();
  await updater.check();
  expect(updater.state()).toEqual({ kind: "none" });
  offering(({ mac, win }) => ({ mac: { ...mac, minSystem: "15.1" }, win: { ...win, minSystem: "99.0" } }));
  await updater.check();
  expect(updater.state()).toEqual({ kind: "available", version: "0.11.1" });
});

test("a version this one cannot install by itself leads to the site and is never downloaded", async () => {
  offering(() => ({ selfUpdateFrom: "0.11.1" }));
  const updater = make();
  await updater.check();
  expect(updater.state()).toEqual({ kind: "onSite", version: "0.11.1" });
  await updater.install();
  expect(requests).toEqual(BOTH);
  offering(() => ({ selfUpdateFrom: "0.11.0" }));
  await updater.check();
  expect(updater.state()).toEqual({ kind: "available", version: "0.11.1" });
  offering(() => ({ selfUpdateFrom: "0.11.1" })); // learnt after the offer
  requests = [];
  await updater.install();
  expect(updater.state()).toEqual({ kind: "onSite", version: "0.11.1" });
  expect(requests).toEqual(BOTH);
});

test("a press with nothing offered does nothing", async () => {
  await make().install();
  expect(requests).toEqual([]);
  expect(log).toEqual([]);
});
