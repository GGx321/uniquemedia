import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { nativeResponse } from "../nativeGlobals";
import type { UpdateFetch } from "../src/node/update/download";
import type { UpdateInstaller } from "../src/node/update/installer";
import { InPlaceRefused } from "../src/node/update/macInstall";
import { UPDATE_URL } from "../src/node/update/manifest";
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
let slot: BatchSlot;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-updater-"));
  log = [];
  states = [];
  requests = [];
  slot = createBatchSlot();
  store = { update: () => envelopeOf(manifestOf("0.11.1", bytes), privateKey), installer: () => new nativeResponse(bytes) };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const fetchStore: UpdateFetch = async (url) => {
  requests.push(url === UPDATE_URL ? "update.json" : (url.split("/").at(-1) ?? ""));
  if (url !== UPDATE_URL) return store.installer();
  const update = store.update();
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
    currentVersion: "0.11.0", platform: "mac", updatesDir: dir, fetch: fetchStore, batch: slot, installer,
    openFile: async (path) => { log.push(`open ${basename(path)}`); },
    send: (state) => { states.push(state); },
    quit: () => { log.push("quit"); },
    publicKey,
    ...over,
  });
}
const kinds = (): string[] => states.map((s) => s.kind).filter((kind, i, all) => kind !== all[i - 1]);
const until = async (met: () => boolean) => { for (let i = 0; i < 200 && !met(); i++) await Bun.sleep(5); expect(met()).toBe(true); };
/** A batch that runs until `finish` is called. */
function batch() {
  let finish = () => {};
  const done = slot.run(() => new Promise<void>((resolve) => { finish = resolve; }));
  return { finish: () => finish(), done };
}

test("a newer version is offered, and nothing is downloaded before the press", async () => {
  const updater = make();
  await updater.check();
  expect(updater.state()).toEqual({ kind: "available", version: "0.11.1" });
  expect(states).toEqual([{ kind: "available", version: "0.11.1" }]);
  expect(requests).toEqual(["update.json"]);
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
  expect(requests).toEqual(["update.json"]);
  running.finish();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("a batch started while it downloads or prepares is never cut short", async () => {
  let running = { finish: () => {}, done: Promise.resolve() };
  const updater = make({
    installer: {
      prepare: async (...args) => {
        running = batch();
        return installer.prepare(...args);
      },
    },
  });
  await updater.check();
  const done = updater.install();
  await until(() => updater.state().kind === "waiting");
  expect(log).toEqual(["prepare 0.11.1 50000"]);
  running.finish();
  await done;
  expect(log).toEqual(["prepare 0.11.1 50000", "commit", "quit"]);
});

test("Later hides the offer for good: the next checks do not bring it back", async () => {
  const updater = make();
  await updater.check();
  updater.later();
  expect(updater.state()).toEqual({ kind: "none" });
  await updater.check();
  expect(updater.state()).toEqual({ kind: "none" });
  expect(requests).toEqual(["update.json"]);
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
  expect(requests.filter((r) => r !== "update.json")).toHaveLength(1);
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

test("a press with nothing offered does nothing", async () => {
  await make().install();
  expect(requests).toEqual([]);
  expect(log).toEqual([]);
});
