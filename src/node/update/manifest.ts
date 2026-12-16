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
/** Our own domain. It is asked first and only passes the store's answer on
 *  (landing/vercel.json): installed apps keep these addresses for good, and this
 *  is the one that can be pointed at another store later. */
export const SITE_ORIGIN = "https://uniquemedia.asmlk.dev";
export const UPDATE_URLS = [`${SITE_ORIGIN}/update.json`, `${STORE_ORIGIN}${STORE_FOLDER}update.json`] as const;
/** Where an installer may lie. */
const INSTALLER_ORIGINS = [STORE_ORIGIN, SITE_ORIGIN];

/** An installer is about 160 MB; anything near this is a mistake. */
export const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;

export type UpdatePlatform = "mac" | "win";

export interface UpdateAsset {
  url: string;
  size: number;
  /** Lowercase hex. */
  sha512: string;
  /** The oldest system version this one starts on; left out, any. */
  minSystem?: string;
}

export interface UpdateManifest extends Record<UpdatePlatform, UpdateAsset> {
  version: string;
  publishedAt: string;
  /** The oldest app version that can install this one by itself; an older one
   *  sends its user to the site. Left out, every version can. */
  selfUpdateFrom?: string;
}

const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** «12.0», «10.0.17763»: systems do not all count in three parts. */
const SYSTEM_VERSION = /^\d{1,6}(\.\d{1,6}){0,3}$/;

const refuse = (what: string): never => {
  throw new Error(`update.json refused: ${what}`);
};

/** Negative when `a` is older than `b`. Plain numbers with dots; a part that is left out counts as 0. */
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
  const { url, size, sha512, minSystem } = recordOf(value, what);
  if (typeof url !== "string" || !URL.canParse(url)) return refuse(`${what} has no address`);
  const parsed = new URL(url);
  // `origin` is scheme, host and port together, and never the user name part.
  if (!INSTALLER_ORIGINS.includes(parsed.origin) || parsed.username !== "" || !parsed.pathname.startsWith(STORE_FOLDER)) return refuse(`${what} is not in the store`);
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 1 || size > MAX_INSTALLER_BYTES) return refuse(`${what} has a wrong size`);
  if (typeof sha512 !== "string" || !/^[0-9a-f]{128}$/.test(sha512)) return refuse(`${what} has no sha512`);
  if (minSystem === undefined) return { url, size, sha512 };
  if (typeof minSystem !== "string" || !SYSTEM_VERSION.test(minSystem)) return refuse(`${what} has a wrong minimum system`);
  return { url, size, sha512, minSystem };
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

/** The signed payload as fields, not looked at one by one yet. */
const payloadOf = (text: string, publicKey: string): Record<string, unknown> =>
  recordOf(JSON.parse(signedBytes(text, publicKey).toString("utf8")), "the payload");

function versionOf(value: unknown): string {
  return typeof value === "string" && VERSION.test(value) ? value : refuse("the version is not X.Y.Z");
}

function selfUpdateFromOf(value: unknown): { selfUpdateFrom?: string } {
  if (value === undefined) return {};
  return typeof value === "string" && VERSION.test(value) ? { selfUpdateFrom: value } : refuse("selfUpdateFrom is not X.Y.Z");
}

/** The whole file, as the uploader checks its own work: both systems, every field. */
export function readManifest(text: string, publicKey: string = UPDATE_PUBLIC_KEY): UpdateManifest {
  const { version, publishedAt, selfUpdateFrom, mac, win } = payloadOf(text, publicKey);
  if (typeof publishedAt !== "string" || Number.isNaN(Date.parse(publishedAt))) return refuse("no publishing date");
  return {
    version: versionOf(version), publishedAt,
    mac: assetOf(mac, "the mac file"), win: assetOf(win, "the windows file"),
    ...selfUpdateFromOf(selfUpdateFrom),
  };
}

/** What an installed app takes from the file: its own system's part. */
export interface UpdateOffer {
  version: string;
  asset: UpdateAsset;
  selfUpdateFrom?: string;
}

/**
 * The update for an app of `currentVersion`; null when the file names that
 * version or an older one (an old signed file put back is no update) or has
 * nothing for this system. Throws unless it is signed with the key and what is
 * read from it is right.
 *
 * Installed apps keep this reader for good, so it asks for as little as it can:
 * a mistake in the other system's part, or no such part, is not looked at, and
 * a field that is not known here is passed over, in the payload and beside the
 * signature (where one made with a next key could go). `selfUpdateFrom` in the
 * system's own part wins over the general one.
 */
export function readUpdate(text: string, currentVersion: string, platform: UpdatePlatform, publicKey: string = UPDATE_PUBLIC_KEY): UpdateOffer | null {
  const payload = payloadOf(text, publicKey);
  const version = versionOf(payload.version);
  const own = payload[platform];
  if (compareVersions(version, currentVersion) <= 0 || own === undefined) return null;
  const part = recordOf(own, `the ${platform} file`);
  return { version, asset: assetOf(part, `the ${platform} file`), ...selfUpdateFromOf(part.selfUpdateFrom ?? payload.selfUpdateFrom) };
}

/** Whether a computer with this system version can start the new one. */
export function runsOn(asset: UpdateAsset, systemVersion: string): boolean {
  return asset.minSystem === undefined || compareVersions(asset.minSystem, systemVersion) <= 0;
}
