import { expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";
import { MAX_INSTALLER_BYTES, SITE_ORIGIN, STORE_ORIGIN, UPDATE_PUBLIC_KEY, compareVersions, readManifest, readUpdate, runsOn } from "./manifest";
import { envelopeOf, makeKeys, manifestOf } from "./testUpdate";

const { privateKey, publicKey } = makeKeys();
const read = (text: string, current = "0.11.0") => readUpdate(text, current, "mac", publicKey);

test("a manifest signed with the app's key and newer than the app is read", () => {
  const manifest = manifestOf("0.11.1");
  expect(read(envelopeOf(manifest, privateKey))).toEqual({ version: "0.11.1", asset: manifest.mac });
  expect(readUpdate(envelopeOf(manifest, privateKey), "0.11.0", "win", publicKey)?.asset).toEqual(manifest.win);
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
  expect(() => readUpdate(foreign, "0.11.0", "mac")).toThrow(/signature/);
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
    "a user name on the store's own host": { ...good, mac: { ...mac, url: mac.url.replace("https://", "https://u:p@") } },
    "a minimum system that is no version": { ...good, mac: { ...mac, minSystem: "Tahoe" } },
    "a minimum system that is a number": { ...good, win: { ...mac, minSystem: 10 } },
    "a self-update version that is none": { ...good, selfUpdateFrom: "0.12" },
    "another folder of our own domain": { ...good, mac: { ...mac, url: `${SITE_ORIGIN}/en/a.dmg` } },
    "another folder of the store": { ...good, mac: { ...mac, url: `${STORE_ORIGIN}/other/a.dmg` } },
    "size 0": { ...good, mac: { ...mac, size: 0 } },
    "a size that is not whole": { ...good, mac: { ...mac, size: 1.5 } },
    "a size over the limit": { ...good, mac: { ...mac, size: MAX_INSTALLER_BYTES + 1 } },
    "a short hash": { ...good, mac: { ...mac, sha512: mac.sha512.slice(1) } },
    "a list": [good],
  };
  for (const [what, payload] of Object.entries(wrong)) {
    expect(() => readManifest(envelopeOf(payload, privateKey), publicKey), what).toThrow(/update\.json/);
  }
});

test("the optional fields are read when they are there", () => {
  const good = manifestOf("0.11.1");
  const full = { ...good, selfUpdateFrom: "0.11.0", mac: { ...good.mac, minSystem: "12.0" }, win: { ...good.win, minSystem: "10.0.17763" } };
  expect(readManifest(envelopeOf(full, privateKey), publicKey)).toEqual(full);
  expect(read(envelopeOf(full, privateKey))).toEqual({ version: "0.11.1", asset: full.mac, selfUpdateFrom: "0.11.0" });
});

test("fields a later version adds are ignored, in the payload, in a file's entry and beside the signature", () => {
  // The format cannot be changed for apps already installed, only added to.
  const good = manifestOf("0.11.1");
  const later = { ...good, notes: { en: "New" }, mac: { ...good.mac, arch: "arm64" }, linux: { url: 1 } };
  const envelope: object = JSON.parse(envelopeOf(later, privateKey));
  expect(read(JSON.stringify({ ...envelope, signature2: "another key's", keyId: 2 }))).toEqual({ version: "0.11.1", asset: good.mac });
});

test("a version runs on its minimum system and newer ones, and anywhere when none is named", () => {
  const { mac } = manifestOf("0.11.1");
  const needs = (minSystem: string) => ({ ...mac, minSystem });
  expect(runsOn(needs("12.0"), "12.0")).toBe(true);
  expect(runsOn(needs("12.0"), "27.2.1")).toBe(true);
  expect(runsOn(needs("13.0"), "12.7.6")).toBe(false);
  expect(runsOn(needs("10.0.22000"), "10.0.19045")).toBe(false);
  expect(runsOn(mac, "1.0")).toBe(true);
});

test("text that is not an envelope is refused", () => {
  for (const text of ["", "null", "[]", "<html>", '{"payload":1,"signature":"a"}']) expect(() => readManifest(text, publicKey)).toThrow();
});

test("the key the app carries is an Ed25519 public key", () => {
  const key = createPublicKey({ key: Buffer.from(UPDATE_PUBLIC_KEY, "base64"), format: "der", type: "spki" });
  expect(key.asymmetricKeyType).toBe("ed25519");
});

test("an installer may lie on our own domain too, so the store can be moved without cutting installed apps off", () => {
  const { privateKey, publicKey } = makeKeys();
  const moved = manifestOf("0.11.1");
  moved.mac = { ...moved.mac, url: `${SITE_ORIGIN}/uniquemedia/0.11.1/a.dmg` };
  expect(readUpdate(envelopeOf(moved, privateKey), "0.11.0", "mac", publicKey)?.asset.url).toBe(moved.mac.url);
});

test("an app reads the part of its own system only: the other one may be wrong or missing", () => {
  const good = manifestOf("0.11.1");
  const { win: _win, ...macOnly } = good;
  for (const payload of [macOnly, { ...good, win: { url: "https://elsewhere.example/a.exe" } }]) {
    const text = envelopeOf(payload, privateKey);
    expect(readUpdate(text, "0.11.0", "mac", publicKey)?.asset).toEqual(good.mac);
    expect(() => readManifest(text, publicKey)).toThrow(/windows/); // the uploader wants both
  }
  expect(readUpdate(envelopeOf(macOnly, privateKey), "0.11.0", "win", publicKey)).toBeNull();
});

test("the oldest version that installs by itself can be told for one system alone", () => {
  const good = manifestOf("0.11.1");
  const text = envelopeOf({ ...good, selfUpdateFrom: "0.10.0", win: { ...good.win, selfUpdateFrom: "0.11.1" } }, privateKey);
  expect(readUpdate(text, "0.11.0", "mac", publicKey)?.selfUpdateFrom).toBe("0.10.0");
  expect(readUpdate(text, "0.11.0", "win", publicKey)?.selfUpdateFrom).toBe("0.11.1");
});
