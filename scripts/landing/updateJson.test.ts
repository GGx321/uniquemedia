import { afterAll, beforeAll, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nativeResponse } from "../../nativeGlobals";
import { readUpdate, type UpdateManifest } from "../../src/node/update/manifest";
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
  expect(readUpdate(text, "0.11.0", publicKey)).toEqual(manifest);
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
