import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import { compareVersions, type UpdateAsset, type UpdateManifest, type UpdatePlatform } from "./manifest";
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

/** The store answered that it has no such file. */
class NotInStore extends UpdateError {
  constructor(url: string) {
    super("network", `${url}: not in the store`);
  }
}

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
    if (response.status === 404) throw new NotInStore(url);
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

/** The text of the `update.json` at `url`, not looked at yet; null when there is none,
 *  which is how a version is taken back. Throws when the store cannot be reached. */
export async function fetchUpdateText(fetch: UpdateFetch, url: string, signal?: AbortSignal, timeoutMs = 30_000): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  try {
    await receive({
      fetch, url, limit: MAX_UPDATE_JSON_BYTES, stallMs: timeoutMs, signal,
      onChunk: (chunk) => { chunks.push(chunk); },
    });
  } catch (err) {
    if (err instanceof NotInStore) return null;
    throw err;
  }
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
    const stat = await lstat(path);
    return stat.isFile() && stat.size === asset.size && (await sha512OfFile(path)) === asset.sha512;
  } catch {
    return false;
  }
}

/**
 * The same check once more, for the moment right before the file is opened or
 * run: hours can lie between the download and that, and any program of the same
 * user can write here. What fails is removed. Neither hdiutil nor Windows takes
 * an open file instead of a path, so some milliseconds between this and their
 * own look at the path remain; a program that can hit them could as well change
 * the installed app itself.
 */
export async function assertWhole(path: string, asset: UpdateAsset): Promise<void> {
  if (await isWhole(path, asset)) return;
  await discard(path);
  throw new UpdateError("damaged", `${path}: not the file that was signed`);
}

/** What cannot be removed now (Windows keeps a running installer) goes at the next start. */
async function discard(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true }).catch(() => {});
}

/** Never through a link: what that leads to is not ours. */
const isFolder = (path: string): Promise<boolean> => lstat(path).then((s) => s.isDirectory(), () => false);

/** The folders that downloads have made here, by the name `mkdtemp` gives them.
 *  Whatever else lies in `updatesDir` is left alone. */
export async function downloadFolders(updatesDir: string): Promise<{ path: string; version: string }[]> {
  if (!(await isFolder(updatesDir))) return [];
  const entries = await readdir(updatesDir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const version = /^(\d+\.\d+\.\d+)-[A-Za-z0-9]{6}$/.exec(entry.name)?.[1];
    return entry.isDirectory() && version !== undefined ? [{ path: join(updatesDir, entry.name), version }] : [];
  });
}

/**
 * The checked installer of this version and system, as a path under
 * `updatesDir`. One that an earlier press has downloaded is used again if it is
 * still whole; every other download is removed first. A new one goes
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
  if (!(await isFolder(updatesDir))) {
    await rm(updatesDir, { force: true }); // a link or a file in its place, not what it leads to
    await mkdir(updatesDir, { recursive: true });
  }

  let ready: string | null = null;
  for (const folder of await downloadFolders(updatesDir)) {
    const path = join(folder.path, name);
    if (ready === null && (await isWhole(path, asset))) ready = path;
    else await discard(folder.path);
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
export async function cleanUpdates(updatesDir: string, currentVersion: string, log: (line: string) => void): Promise<void> {
  for (const { path, version } of await downloadFolders(updatesDir)) {
    if (compareVersions(version, currentVersion) > 0) {
      const files = await readdir(path).catch((): string[] => []);
      if (files.includes(installerName(version, "mac")) || files.includes(installerName(version, "win"))) continue;
    }
    await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 })
      .catch((err: unknown) => log(`${path} could not be removed: ${String(err)}`));
  }
}
