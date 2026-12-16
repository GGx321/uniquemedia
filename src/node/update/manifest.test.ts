import { expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";
import { MAX_INSTALLER_BYTES, STORE_ORIGIN, UPDATE_PUBLIC_KEY, compareVersions, readManifest, readUpdate } from "./manifest";
import { envelopeOf, makeKeys, manifestOf } from "./testUpdate";

const { privateKey, publicKey } = makeKeys();
const read = (text: string, current = "0.11.0") => readUpdate(text, current, publicKey);

test("a manifest signed with the app's key and newer than the app is read", () => {
  const manifest = manifestOf("0.11.1");
  expect(read(envelopeOf(manifest, privateKey))).toEqual(manifest);
});

test("a payload altered after signing is refused", () => {
  const envelope: { payload: string; signature: string } = JSON.parse(envelopeOf(manifestOf("0.11.1"), privateKey));
  const altered = Buffer.from(JSON.stringify(manifestOf("0.11.2"))).toString("base64");
  expect(() => read(JSON.stringify({ ...envelope, payload: altered }))).toThrow(/signature/);
});

test("an altered, missing or empty signature is refused", () => {
  const envelope: { payload: string; signature: string } = JSON.parse(envelopeOf(manifestOf("0.11.1"), privateKey));
  const bytes = Buffer.from(envelope.signature, "base64");
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  for (const signature of [bytes.toString("base64"), "", undefined, 7]) {
    expect(() => read(JSON.stringify({ ...envelope, signature }))).toThrow(/signature/);
  }
});

test("a manifest signed with another key is refused, also by the key the app carries", () => {
  const foreign = envelopeOf(manifestOf("0.11.1"), makeKeys().privateKey);
  expect(() => read(foreign)).toThrow(/signature/);
  expect(() => readUpdate(foreign, "0.11.0")).toThrow(/signature/);
});

test("the signature is checked before the payload is parsed", () => {
  // Not JSON at all: a parser that ran first would complain about that.
  expect(() => read(envelopeOf("{ not json", makeKeys().privateKey))).toThrow(/signature/);
  expect(() => read(envelopeOf("{ not json", privateKey))).not.toThrow(/signature/);
});

test("the app's own version and an older one are no update", () => {
  for (const version of ["0.11.0", "0.10.9", "0.9.99"]) expect(read(envelopeOf(manifestOf(version), privateKey))).toBeNull();
});

test("versions are compared as numbers", () => {
  expect(compareVersions("0.10.0", "0.9.9")).toBeGreaterThan(0);
  expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
  expect(compareVersions("0.10.2", "0.10.2")).toBe(0);
  expect(read(envelopeOf(manifestOf("0.11.10"), privateKey), "0.11.9")?.version).toBe("0.11.10");
});

test("a signed manifest with a wrong field is refused", () => {
  const good = manifestOf("0.11.1");
  const { mac } = good;
  const wrong: Record<string, unknown> = {
    "version with a tag": { ...good, version: "v0.11.1" },
    "version that is no text": { ...good, version: 11 },
    "no date": { ...good, publishedAt: "soon" },
    "no windows file": { ...good, win: undefined },
    "plain http": { ...good, mac: { ...mac, url: mac.url.replace("https:", "http:") } },
    "another host": { ...good, mac: { ...mac, url: "https://evil.example/uniquemedia/a.dmg" } },
    "a host that only starts like the store": { ...good, mac: { ...mac, url: `${STORE_ORIGIN}.evil.example/uniquemedia/a.dmg` } },
    "the store's host as a user name": { ...good, mac: { ...mac, url: `${STORE_ORIGIN}@evil.example/uniquemedia/a.dmg` } },
    "another folder of the store": { ...good, mac: { ...mac, url: `${STORE_ORIGIN}/other/a.dmg` } },
    "size 0": { ...good, mac: { ...mac, size: 0 } },
    "a size that is not whole": { ...good, mac: { ...mac, size: 1.5 } },
    "a size over the limit": { ...good, mac: { ...mac, size: MAX_INSTALLER_BYTES + 1 } },
    "a short hash": { ...good, mac: { ...mac, sha512: mac.sha512.slice(1) } },
    "a list": [good],
  };
  for (const [what, payload] of Object.entries(wrong)) {
    expect(() => read(envelopeOf(payload, privateKey)), what).toThrow(/update\.json/);
  }
});

test("text that is not an envelope is refused", () => {
  for (const text of ["", "null", "[]", "<html>", '{"payload":1,"signature":"a"}']) expect(() => readManifest(text, publicKey)).toThrow();
});

test("the key the app carries is an Ed25519 public key", () => {
  const key = createPublicKey({ key: Buffer.from(UPDATE_PUBLIC_KEY, "base64"), format: "der", type: "spki" });
  expect(key.asymmetricKeyType).toBe("ed25519");
});
