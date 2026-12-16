import { createPublicKey, verify } from "node:crypto";

/**
 * `update.json`, the one file that tells the app about a newer version. The
 * store is public and whoever gets its upload token can write there, so the
 * file proves nothing by its address: it carries a signature made with a key
 * the store never sees, and nothing in it is read before that is checked.
 *
 * Only node:crypto here: the uploader (scripts/landing/upload.ts) reads its own
 * work back through this module, so what it publishes is what the app accepts.
 */

/** Ed25519, SPKI DER in base64. Its private half is the repository secret
 *  UPDATE_SIGNING_KEY. A constant on purpose: nothing at run time replaces it. */
export const UPDATE_PUBLIC_KEY = "MCowBQYDK2VwAyEA+Kdxs1MuObzJuEx+dZxpwwNodrCJEai3YufzgGumtDc=";

export const STORE_ORIGIN = "https://tympjxuqxtqztyzm.public.blob.vercel-storage.com";
const STORE_FOLDER = "/uniquemedia/";
export const UPDATE_URL = `${STORE_ORIGIN}${STORE_FOLDER}update.json`;

/** An installer is about 160 MB; anything near this is a mistake. */
export const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

export type UpdatePlatform = "mac" | "win";

export interface UpdateAsset {
  url: string;
  size: number;
  /** Lowercase hex. */
  sha512: string;
}

export interface UpdateManifest extends Record<UpdatePlatform, UpdateAsset> {
  version: string;
  publishedAt: string;
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

const refuse = (what: string): never => {
  throw new Error(`update.json refused: ${what}`);
};

/** Negative when `a` is older than `b`. Both are plain X.Y.Z. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function recordOf(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse(`${what} is not an object`);
  return Object.fromEntries(Object.entries(value));
}

function assetOf(value: unknown, what: string): UpdateAsset {
  const { url, size, sha512 } = recordOf(value, what);
  if (typeof url !== "string" || !URL.canParse(url)) return refuse(`${what} has no address`);
  const parsed = new URL(url);
  // `origin` is scheme, host and port together, and never the user name part.
  if (parsed.origin !== STORE_ORIGIN || !parsed.pathname.startsWith(STORE_FOLDER)) return refuse(`${what} is not in the store`);
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1 || size > MAX_INSTALLER_BYTES) return refuse(`${what} has a wrong size`);
  if (typeof sha512 !== "string" || !/^[0-9a-f]{128}$/.test(sha512)) return refuse(`${what} has no sha512`);
  return { url, size, sha512 };
}

/** The payload's bytes, once their signature is found good. */
function signedBytes(text: string, publicKey: string): Buffer {
  const { payload, signature } = recordOf(JSON.parse(text), "the file");
  if (typeof payload !== "string" || typeof signature !== "string") return refuse("no payload or no signature");
  const bytes = Buffer.from(payload, "base64");
  const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
  if (!verify(null, bytes, key, Buffer.from(signature, "base64"))) return refuse("the signature does not match");
  return bytes;
}

/** Throws unless the text is signed with the key and every field is right. */
export function readManifest(text: string, publicKey: string = UPDATE_PUBLIC_KEY): UpdateManifest {
  const payload: unknown = JSON.parse(signedBytes(text, publicKey).toString("utf8"));
  const { version, publishedAt, mac, win } = recordOf(payload, "the payload");
  if (typeof version !== "string" || !VERSION.test(version)) return refuse("the version is not X.Y.Z");
  if (typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) return refuse("no publishing date");
  return { version, publishedAt, mac: assetOf(mac, "the mac file"), win: assetOf(win, "the windows file") };
}

/** The manifest when it is an update for `currentVersion`, null when it names
 *  that version or an older one: an old signed file put back is no update. */
export function readUpdate(text: string, currentVersion: string, publicKey: string = UPDATE_PUBLIC_KEY): UpdateManifest | null {
  const manifest = readManifest(text, publicKey);
  return compareVersions(manifest.version, currentVersion) > 0 ? manifest : null;
}
