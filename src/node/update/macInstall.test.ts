import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { InPlaceRefused, bundleOf, canRemove, checkCopy, cleanMacLeftovers, codeHashOf, relaunchAfterExit, stageMacUpdate, swapMacUpdate } from "./macInstall";
import { macInstaller } from "./installer";
import type { UpdateAsset } from "./manifest";
import { UpdateError } from "./problem";
import { makeApp, makeDmg } from "./testMacApp";
import { assetOf } from "./testUpdate";
import { runTool } from "./tools";

test("the bundle is found from the executable; a bare binary and a translocated app have none", () => {
  expect(bundleOf("/Applications/uniquemedia.app/Contents/MacOS/uniquemedia")).toBe("/Applications/uniquemedia.app");
  expect(bundleOf("/Users/a/My Apps/uniquemedia 2.app/Contents/MacOS/uniquemedia")).toBe("/Users/a/My Apps/uniquemedia 2.app");
  expect(bundleOf("/usr/local/bin/uniquemedia")).toBeNull();
  expect(bundleOf("/private/var/folders/x/T/AppTranslocation/1B2C/d/uniquemedia.app/Contents/MacOS/uniquemedia")).toBeNull();
});

test("a tool that hangs is stopped at its time limit", async () => {
  const started = Date.now();
  await expect(runTool("/bin/sleep", ["20"], { ms: 100 })).rejects.toThrow(/sleep/);
  expect(Date.now() - started).toBeLessThan(5000);
});

// Real folders, a real image, the system's own tools; the app in it is a copy of /usr/bin/true and is never started.
describe.skipIf(process.platform !== "darwin")("on real folders", () => {
  let images = "";
  let good = "";
  let asset: UpdateAsset;
  let dir = "";
  let bundle = "";
  beforeAll(() => {
    images = realpathSync(mkdtempSync(join(tmpdir(), "unique-dmg-")));
    good = makeDmg(images, { version: "0.11.1" }); // one image for all: making it takes about 5 s
    asset = assetOf("0.11.1/Demo.dmg", readFileSync(good));
  }, 60_000); // bunfig's limit is for tests, a hook has 5 s of its own
  afterAll(() => rmSync(images, { recursive: true, force: true }));
  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "unique-apps-")));
    bundle = makeApp(join(dir, "Demo.app"), { version: "0.11.0" });
  });
  afterEach(() => {
    chmodSync(dir, 0o755);
    rmSync(dir, { recursive: true, force: true });
  });

  const stage = (over: Partial<Parameters<typeof stageMacUpdate>[0]> = {}) =>
    stageMacUpdate({ dmg: good, asset, version: "0.11.1", bundle, signal: new AbortController().signal, ...over });
  const textOf = (app: string): string => readFileSync(join(app, "Contents", "Resources", "text.txt"), "utf8");
  const mountTable = (): string => spawnSync("/sbin/mount", { encoding: "utf8" }).stdout;
  const mounts = (): string[] => mountTable().split("\n").filter((l) => l.includes(images));
  const leftInImages = (): string[] => readdirSync(images).filter((name) => name.startsWith("mnt-"));
  const problemOf = (p: Promise<unknown>): Promise<string> =>
    p.then(() => "none", (err: unknown) => (err instanceof InPlaceRefused ? "refused" : err instanceof UpdateError ? err.problem : String(err)));
  /** The old app is whole, nothing lies beside it and no image is mounted. */
  const untouched = () => {
    expect(readdirSync(dir)).toEqual(["Demo.app"]);
    expect(textOf(bundle)).toBe("0.11.0");
    expect(mounts()).toEqual([]);
    expect(leftInImages()).toEqual([]);
  };

  test("staging puts the new app beside the running one, hidden, and lets go of the image", async () => {
    const staged = await stage();
    expect(dirname(staged)).toBe(dir);
    expect(staged).toMatch(/\/\.Demo\.app\.new-[^/]+$/);
    expect(textOf(staged)).toBe("0.11.1");
    expect(textOf(bundle)).toBe("0.11.0");
    expect(mounts()).toEqual([]);
    expect(leftInImages()).toEqual([]);
  });

  test("the swap puts the new app under the old name and the next start removes the old one", async () => {
    swapMacUpdate(bundle, await stage());
    expect(textOf(bundle)).toBe("0.11.1");
    expect(spawnSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]).status).toBe(0);
    expect(readdirSync(dir)).toHaveLength(2); // the backup is still there
    await cleanMacLeftovers(bundle, join(dir, "no-updates-yet"), console.error);
    expect(readdirSync(dir)).toEqual(["Demo.app"]);
    expect(textOf(bundle)).toBe("0.11.1");
  });

  test("a swap whose second step fails is undone", async () => {
    const staged = await stage();
    rmSync(staged, { recursive: true });
    expect(() => swapMacUpdate(bundle, staged)).toThrow(UpdateError);
    untouched();
  });

  test("an app whose seal is broken is refused", async () => {
    const staged = makeApp(join(dir, "New.app"), { version: "0.11.1" });
    const hash = await codeHashOf(staged);
    await checkCopy(staged, bundle, "0.11.1", hash);
    appendFileSync(join(staged, "Contents", "Resources", "text.txt"), "altered");
    expect(await problemOf(checkCopy(staged, bundle, "0.11.1", hash))).toBe("damaged");
  });

  test("a copy swapped for another app is refused, though that one is signed, has the same id and the same version", async () => {
    const ours = await codeHashOf(makeApp(join(dir, "New.app"), { version: "0.11.1" }));
    const theirs = makeApp(join(dir, "Evil.app"), { version: "0.11.1", text: "evil" });
    expect(await problemOf(checkCopy(theirs, bundle, "0.11.1", ours))).toBe("damaged");
  });

  test("an image that changed since it was downloaded is refused before it is opened", async () => {
    const dmg = join(images, "changed.dmg");
    const other = readFileSync(good);
    other[other.length >> 1] = (other[other.length >> 1] ?? 0) ^ 1;
    writeFileSync(dmg, other);
    expect(await problemOf(stage({ dmg }))).toBe("damaged");
    expect(existsSync(dmg)).toBe(false);
    untouched();
  });

  test("an app that this user could not remove afterwards is left for doing it by hand", async () => {
    expect(await canRemove(bundle)).toBe(true);
    expect(await canRemove("/System/Applications/Calculator.app")).toBe(false); // another user's
    const inner = join(bundle, "Contents", "Resources");
    chmodSync(inner, 0o555);
    expect(await problemOf(stage())).toBe("refused");
    chmodSync(inner, 0o755);
    untouched();
  });

  test("a version that needs a newer macOS is refused while the old one still runs", async () => {
    const staged = makeApp(join(dir, "New.app"), { version: "0.11.1", minSystem: "99.0" });
    expect(await problemOf(checkCopy(staged, bundle, "0.11.1", await codeHashOf(staged)))).toBe("system");
  });

  test("an app of another version is refused", async () => {
    expect(await problemOf(stage({ version: "0.11.2" }))).toBe("damaged");
    untouched();
  });

  test("an app with another bundle id than the running one is refused", async () => {
    rmSync(bundle, { recursive: true });
    makeApp(bundle, { version: "0.11.0", id: "test.someone.else" });
    expect(await problemOf(stage())).toBe("damaged");
    untouched();
  });

  test("an image the user still has open from the time before means doing it by hand again", async () => {
    const mount = mkdtempSync(join(images, "finder-"));
    spawnSync("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, good]);
    try {
      expect(await problemOf(stage())).toBe("refused");
      expect(mounts()).toHaveLength(1); // theirs is left alone
    } finally {
      spawnSync("/usr/bin/hdiutil", ["detach", mount, "-force"]);
    }
    untouched();
  });

  test("a folder the app may not write to means doing it by hand, before and at the swap", async () => {
    chmodSync(dir, 0o555);
    expect(await problemOf(stage())).toBe("refused");
    untouched();
    chmodSync(dir, 0o755);
    const staged = await stage();
    chmodSync(dir, 0o555);
    expect(() => swapMacUpdate(bundle, staged)).toThrow(InPlaceRefused);
    expect(textOf(bundle)).toBe("0.11.0");
  });

  test("stopping it half way leaves no copy and no mounted image", async () => {
    const abort = new AbortController();
    const running = problemOf(stage({ signal: abort.signal }));
    await Bun.sleep(40);
    abort.abort();
    expect(await running).toBe("install");
    untouched();
  });

  // Bun deletes folders in its own way; the app runs on Node's, with Electron's view of archives on top.
  test.skipIf(Bun.which("node") === null)("the old version is removed although Electron shows its app.asar as a folder", async () => {
    const backup = makeApp(join(dir, ".Demo.app.old-12ab12ab"), { version: "0.10.0" });
    writeFileSync(join(backup, "Contents", "Resources", "app.asar"), "an archive");
    const patch = join(dir, "electronFs.cjs");
    // From lib/node/asar-fs-wrapper.ts of Electron 43: the root of an archive is a directory.
    writeFileSync(patch, `
      const fs = require("node:fs");
      const { lstat } = fs;
      fs.lstat = (path, options, done) => {
        if (typeof options === "function") [options, done] = [{}, options];
        lstat(path, options, (err, stats) => {
          if (!err && String(path).endsWith(".asar")) stats.isDirectory = () => true;
          done(err, stats);
        });
      };`);
    const entry = join(dir, "clean.ts");
    writeFileSync(entry, `import { cleanMacLeftovers } from ${JSON.stringify(join(import.meta.dir, "macInstall.ts"))};
      await cleanMacLeftovers(${JSON.stringify(bundle)}, ${JSON.stringify(join(dir, "none"))}, (line) => console.log(line));`);
    const built = await Bun.build({ entrypoints: [entry], target: "node", outdir: join(dir, "built"), naming: "clean.mjs" });
    expect(built.success).toBe(true);
    const ran = spawnSync("node", ["--require", patch, join(dir, "built", "clean.mjs")], { encoding: "utf8" });
    expect(ran.stdout + ran.stderr).toBe("");
    expect(existsSync(backup)).toBe(false);
  });

  test("what the cleaning cannot remove is said with its reason", async () => {
    const backup = join(dir, ".Demo.app.old-12ab12ab");
    mkdirSync(join(backup, "Contents"), { recursive: true });
    writeFileSync(join(backup, "Contents", "file"), "x");
    chmodSync(join(backup, "Contents"), 0o555);
    const said: string[] = [];
    await cleanMacLeftovers(bundle, join(dir, "none"), (line) => said.push(line));
    chmodSync(join(backup, "Contents"), 0o755);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(backup);
    expect(said[0]).toMatch(/denied/i);
  });

  test("the next start frees an image and a copy that a crash left, and nothing else", async () => {
    const updates = join(dir, "updates");
    const mount = join(updates, "0.11.1-abcdef", "mnt-abcdef");
    mkdirSync(mount, { recursive: true });
    spawnSync("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, good]);
    expect(mountTable()).toContain(mount);
    for (const name of [".Demo.app.new-12ab12ab", ".Demo.app.old-34cd34cd", ".Other.app.old-34cd34cd", ".Demo.app.oldest"]) mkdirSync(join(dir, name));
    symlinkSync(join(dir, ".Demo.app.oldest"), join(dir, ".Demo.app.old-56ef56ef"));
    await cleanMacLeftovers(bundle, updates, console.error);
    expect(existsSync(mount)).toBe(false);
    expect(mountTable()).not.toContain(mount);
    expect(readdirSync(dir).sort()).toEqual([".Demo.app.old-56ef56ef", ".Demo.app.oldest", ".Other.app.old-34cd34cd", "Demo.app", "updates"]);
  });

  test("the whole way: prepared beside the app, what the quit needs is loaded, then swapped and opened after the old process", async () => {
    const opened = join(dir, "opened");
    const opener = join(dir, "opener.sh");
    writeFileSync(opener, `#!/bin/sh\necho "$2" > "${opened}"\n`);
    chmodSync(opener, 0o755);
    const old = spawn("/bin/sleep", ["30"]);
    const loadedOver: string[] = [];
    const installer = macInstaller({
      exePath: join(bundle, "Contents", "MacOS", "Demo"), pid: old.pid ?? 0, opener,
      beforeSwap: async () => { loadedOver.push(textOf(bundle)); },
    });
    const signal = new AbortController().signal;

    await (await installer.prepare(good, "0.11.1", signal, asset)).discard();
    expect(readdirSync(dir).sort()).toEqual(["Demo.app", "opener.sh"]);

    (await installer.prepare(good, "0.11.1", signal, asset)).commit();
    expect(loadedOver).toEqual(["0.11.0", "0.11.0"]); // while the old files were still under their name
    expect(textOf(bundle)).toBe("0.11.1");
    old.kill();
    for (let i = 0; i < 50 && !existsSync(opened); i++) await Bun.sleep(100);
    expect(readFileSync(opened, "utf8").trim()).toBe(bundle);

    const bare = macInstaller({ exePath: "/usr/bin/true", pid: 1, beforeSwap: async () => {} });
    expect(await problemOf(bare.prepare(good, "0.11.1", signal, asset))).toBe("refused");
  });

  test("the new version is opened only after the old process has ended", async () => {
    // Stands in for /usr/bin/open: writes down what it was asked to open.
    const opened = join(dir, "opened");
    const opener = join(dir, "opener.sh");
    writeFileSync(opener, `#!/bin/sh\nprintf '%s|' "$@" > "${opened}"\n`);
    chmodSync(opener, 0o755);
    const old = spawn("/bin/sleep", ["30"]);
    const gone = new Promise((resolve) => old.once("exit", resolve));
    relaunchAfterExit(old.pid ?? 0, bundle, opener);
    await Bun.sleep(600);
    expect(existsSync(opened)).toBe(false);
    old.kill();
    await gone;
    for (let i = 0; i < 50 && !existsSync(opened); i++) await Bun.sleep(100);
    expect(readFileSync(opened, "utf8")).toBe(`-n|${bundle}|`);
  });
});
