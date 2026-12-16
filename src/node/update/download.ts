import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, open, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { UPDATE_URL, compareVersions, type UpdateAsset, type UpdateManifest, type UpdatePlatform } from "./manifest";
import { UpdateError, systemCode } from "./problem";

/** The part of `fetch` this needs. The app passes Electron's `net.fetch`, which
 *  goes through the system's proxy; redirects are refused because the store
 *  never sends one, and nothing is put into the browser cache. */
export type UpdateFetch = (
  url: string,
  init: { signal: AbortSignal; redirect: "error"; cache: "no-store"; credentials: "omit" }
) => Promise<Response>;

/** No bytes for this long means the connection is dead. */
const STALL_MS = 60_000;
/** The real file is under 2 KB. */
const MAX_UPDATE_JSON_BYTES = 64 * 1024;

/**
 * Reads one answer of the store to its end, handing over each chunk. Gives up
 * when the caller aborts, when nothing arrives for `stallMs`, and at the first
 * byte over `limit`, without waiting for the rest. Asked for once: a retry is
 * the user's to start, since every installer counts against the store's traffic.
 */
async function receive(opts: {
  fetch: UpdateFetch;
  url: string;
  limit: number;
  stallMs: number;
  signal?: AbortSignal;
  onChunk: (chunk: Uint8Array, received: number) => void | Promise<void>;
}): Promise<number> {
  const { url, limit, stallMs, signal } = opts;
  const own = new AbortController();
  const giveUp = () => own.abort();
  // Raced with every wait: a body that ignores the signal must not hold us.
  const gaveUp = new Promise<never>((_, reject) => {
    own.signal.addEventListener("abort", () => reject(new UpdateError("network", `${url}: stopped or stalled`)), { once: true });
  });
  gaveUp.catch(() => {});
  signal?.addEventListener("abort", giveUp, { once: true });
  if (signal?.aborted) giveUp();
  let timer = setTimeout(giveUp, stallMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await Promise.race([
      gaveUp,
      opts.fetch(url, { signal: own.signal, redirect: "error", cache: "no-store", credentials: "omit" }),
    ]);
    if (!response.ok || response.body === null) throw new UpdateError("network", `${url}: HTTP ${response.status}`);
    reader = response.body.getReader();
    let received = 0;
    for (;;) {
      const { done, value } = await Promise.race([gaveUp, reader.read()]);
      if (done) return received;
      clearTimeout(timer);
      timer = setTimeout(giveUp, stallMs);
      received += value.byteLength;
      if (received > limit) throw new UpdateError("damaged", `${url}: longer than ${limit} bytes`);
      await opts.onChunk(value, received);
    }
  } catch (err) {
    throw err instanceof UpdateError ? err : new UpdateError("network", `${url}: ${String(err)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", giveUp);
    own.abort(); // closes the connection, whatever ended the read
    reader?.cancel().catch(() => {});
  }
}

/** The text of `update.json`, not looked at yet. */
export async function fetchUpdateText(fetch: UpdateFetch, timeoutMs = 30_000): Promise<string> {
  const chunks: Uint8Array[] = [];
  await receive({ fetch, url: UPDATE_URL, limit: MAX_UPDATE_JSON_BYTES, stallMs: timeoutMs, onChunk: (chunk) => { chunks.push(chunk); } });
  return Buffer.concat(chunks).toString("utf8");
}

/** Refuses before the work starts rather than in the middle of it. */
export async function assertSpace(dir: string, bytes: number): Promise<void> {
  const { bavail, bsize } = await statfs(dir);
  if (bavail * bsize < bytes) throw new UpdateError("space", `${dir}: ${bytes} bytes are needed, ${bavail * bsize} are free`);
}

const installerName = (version: string, platform: UpdatePlatform): string => `uniquemedia-${version}.${platform === "mac" ? "dmg" : "exe"}`;

/** Lowercase hex; the uploader signs what this says of its files. */
export async function sha512OfFile(path: string): Promise<string> {
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Compared on the disk, not in flight: this is the file that will be opened. */
async function isWhole(path: string, asset: UpdateAsset): Promise<boolean> {
  try {
    return (await stat(path)).size === asset.size && (await sha512OfFile(path)) === asset.sha512;
  } catch {
    return false;
  }
}

/** What cannot be removed now (Windows keeps a running installer) goes at the next start. */
async function discard(path: string, patience: { maxRetries?: number; retryDelay?: number } = {}): Promise<void> {
  await rm(path, { recursive: true, force: true, ...patience }).catch(() => {});
}

/**
 * The checked installer of this version and system, as a path under
 * `updatesDir`. One that an earlier press has downloaded is used again if it is
 * still whole; everything else in the folder is removed first. A download goes
 * into a fresh folder and gets its real name only once size and sha512 agree;
 * whatever goes wrong, nothing of it stays.
 */
export async function obtainInstaller(opts: {
  fetch: UpdateFetch;
  manifest: UpdateManifest;
  platform: UpdatePlatform;
  updatesDir: string;
  signal: AbortSignal;
  /** 0..1 of the file. */
  onProgress: (fraction: number) => void;
  stallMs?: number;
}): Promise<string> {
  const { manifest, platform, updatesDir } = opts;
  const asset = manifest[platform];
  const name = installerName(manifest.version, platform);
  await mkdir(updatesDir, { recursive: true });

  let ready: string | null = null;
  for (const entry of await readdir(updatesDir)) {
    const path = join(updatesDir, entry, name);
    if (ready === null && (await isWhole(path, asset))) ready = path;
    else await discard(join(updatesDir, entry));
  }
  if (ready !== null) return ready;

  await assertSpace(updatesDir, asset.size);
  const dir = await mkdtemp(join(updatesDir, `${manifest.version}-`));
  try {
    const part = join(dir, `${name}.part`);
    const file = await open(part, "wx");
    let received: number;
    try {
      received = await receive({
        fetch: opts.fetch,
        url: asset.url,
        limit: asset.size,
        stallMs: opts.stallMs ?? STALL_MS,
        signal: opts.signal,
        onChunk: async (chunk, soFar) => {
          await file.appendFile(chunk).catch((err: unknown) => {
            throw new UpdateError(systemCode(err) === "ENOSPC" ? "space" : "install", `${part}: ${String(err)}`);
          });
          opts.onProgress(soFar / asset.size);
        },
      });
    } finally {
      await file.close();
    }
    if (received < asset.size) throw new UpdateError("network", `${asset.url}: ended after ${received} of ${asset.size} bytes`);
    if (!(await isWhole(part, asset))) throw new UpdateError("damaged", `${asset.url}: the sha512 does not match`);
    const path = join(dir, name);
    await rename(part, path);
    return path;
  } catch (err) {
    await discard(dir);
    throw err;
  }
}

/** At start: keeps only a finished download of a version still to come. The
 *  patience is for Windows, where the installer that has just started this
 *  version may still be running from the folder. */
export async function cleanUpdates(updatesDir: string, currentVersion: string): Promise<void> {
  for (const entry of await readdir(updatesDir).catch((): string[] => [])) {
    const version = /^(\d+\.\d+\.\d+)-/.exec(entry)?.[1];
    if (version !== undefined && compareVersions(version, currentVersion) > 0) {
      const files = await readdir(join(updatesDir, entry)).catch((): string[] => []);
      if (files.includes(installerName(version, "mac")) || files.includes(installerName(version, "win"))) continue;
    }
    await discard(join(updatesDir, entry), { maxRetries: 5, retryDelay: 1000 });
  }
}
