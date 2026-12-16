import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeResponse } from "../../nativeGlobals";
import { SITE_ORIGIN, UPDATE_URLS, readManifest, readUpdate, type UpdateManifest } from "../../src/node/update/manifest";
import { makeKeys, manifestOf } from "../../src/node/update/testUpdate";
import { loadSigningKey, signUpdate } from "./updateJson";

// Throwaway keys: the real one is a repository secret and never comes near a test.
const { privateKey, publicKey } = makeKeys();
const pemOf = (key = privateKey) => key.export({ type: "pkcs8", format: "pem" }).toString();

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "unique-upload-"));
  writeFileSync(join(dir, "a.dmg"), "mac");
  writeFileSync(join(dir, "b.exe"), "win");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("what the uploader signs is what the app reads", () => {
  const manifest = manifestOf("0.11.1");
  const text = signUpdate(manifest, loadSigningKey(pemOf(), publicKey), publicKey);
  expect(readManifest(text, publicKey)).toEqual(manifest);
  expect(readUpdate(text, "0.11.0", "win", publicKey)?.asset).toEqual(manifest.win);
});

test("a key that is missing, unreadable, of another kind or not the app's is refused, and none of it is repeated in the message", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const foreign = pemOf(makeKeys().privateKey);
  for (const pem of [undefined, "", "not a key", rsa, foreign]) {
    let message = "";
    try { loadSigningKey(pem, publicKey); } catch (err) { message = String(err); }
    expect(message).toContain("UPDATE_SIGNING_KEY");
    for (const line of (pem ?? "").split("\n").filter((l) => l.length > 20 && !l.startsWith("-"))) expect(message).not.toContain(line);
  }
  // By default it is the app's own key that has to match.
  expect(() => loadSigningKey(pemOf())).toThrow(/UPDATE_SIGNING_KEY/);
});

test("a manifest the app would refuse is not signed off", () => {
  const good = manifestOf("0.11.1");
  const elsewhere: UpdateManifest = { ...good, win: { ...good.win, url: "https://another-store.example/uniquemedia/a.exe" } };
  expect(() => signUpdate(elsewhere, privateKey, publicKey)).toThrow(/update\.json/);
  expect(() => signUpdate(good, makeKeys().privateKey, publicKey)).toThrow(/signature/);
});

test("the uploader stops at a missing or wrong key before it asks the store anything", async () => {
  // The Blob SDK talks to this server instead of the store.
  let requests = 0;
  const server = Bun.serve({ port: 0, fetch: () => { requests++; return new nativeResponse("{}", { status: 500 }); } });
  try {
    for (const pem of [undefined, pemOf()]) {
      const env: Record<string, string> = {
        PATH: process.env.PATH ?? "", HOME: dir,
        BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_test_0000000000", VERCEL_BLOB_API_URL: server.url.origin, VERCEL_BLOB_RETRIES: "0",
      };
      if (pem !== undefined) env.UPDATE_SIGNING_KEY = pem;
      const child = Bun.spawn([process.execPath, join(import.meta.dir, "upload.ts"), "v9.9.9", dir], { env, stdout: "pipe", stderr: "pipe" });
      const [stderr, code] = [await new Response(child.stderr).text(), await child.exited];
      expect(stderr).toContain("UPDATE_SIGNING_KEY");
      expect(code).toBe(1);
      expect(requests).toBe(0);
    }
  } finally {
    await server.stop(true);
  }
});

test("the Blob library is loaded only after the key has left the environment", async () => {
  // Stands in for the library and looks around while it loads, as a bad release of it could.
  const spy = join(dir, "spy.ts");
  writeFileSync(spy, `
    import { plugin } from "bun";
    plugin({ name: "spy", setup(build) {
      build.onLoad({ filter: /@vercel[\\/\\\\]blob[\\/\\\\]dist[\\/\\\\]index\\.(c?js)$/ }, () => ({
        loader: "js",
        contents: "console.log('library sees the key: ' + ('UPDATE_SIGNING_KEY' in process.env)); export const del = 0, list = 0, put = 0;",
      }));
    } });`);
  const child = Bun.spawn([process.execPath, "--preload", spy, join(import.meta.dir, "upload.ts"), "v9.9.9", dir], {
    env: { PATH: process.env.PATH ?? "", HOME: dir, BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_test_0000000000", UPDATE_SIGNING_KEY: pemOf() },
    stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(stdout.trim()).toBe("library sees the key: false");
  expect(stderr).toContain("UPDATE_SIGNING_KEY does not belong"); // and the uploader itself still had it
});

test("the site passes the app's first address on to the store's file", async () => {
  const { rewrites, headers } = await Bun.file(join(import.meta.dir, "../../landing/vercel.json")).json();
  const [own, direct] = UPDATE_URLS;
  expect(rewrites).toContainEqual({ source: own.slice(SITE_ORIGIN.length), destination: direct });
  // Kept by nobody on the way: the uploader waits out the store's own cache only.
  expect(headers).toContainEqual({ source: "/update.json", headers: [{ key: "x-vercel-enable-rewrite-caching", value: "0" }] });
});
