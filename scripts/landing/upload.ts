// Usage: bun upload.ts <tag> <dir-with-installers>   (FORCE=true allows a downgrade)
// Uploads the .dmg/.exe to uniquemedia/<version>/ and publishes uniquemedia/latest.json (the site reads it) and
// uniquemedia/update.json (the installed apps read it; signed with UPDATE_SIGNING_KEY).
// The order of every upload, publish, wait and delete comes from planUpload (downloads.ts):
// when the old and new version do not fit the store together it replaces one platform at a time.
import { signingKeyPem } from "./signingKey"; // first: it takes the key out of the environment
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { del, list, put, type ListBlobResultBlob } from "@vercel/blob";
import { sha512OfFile } from "../../src/node/update/download";
import { STORE_ORIGIN, type UpdateAsset } from "../../src/node/update/manifest";
import {
  BLOB_PREFIX,
  LATEST_CACHE_SECONDS,
  LATEST_PATHNAME,
  UPDATE_PATHNAME,
  buildLatest,
  checkDowngrade,
  classifyAssets,
  currentRefsOf,
  effectiveVersion,
  executePlan,
  parseVersion,
  planUpload,
  updateRefsOf,
  type Current,
  type Platform,
  type PlanIo,
} from "./downloads";
import { minSystem } from "./minSystem";
import { loadSigningKey, signUpdate } from "./updateJson";

const CONTENT_TYPES: Record<Platform, string> = {
  mac: "application/x-apple-diskimage",
  win: "application/vnd.microsoft.portable-executable",
};

async function listAll(token: string): Promise<ListBlobResultBlob[]> {
  const blobs: ListBlobResultBlob[] = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: BLOB_PREFIX, cursor, token });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return blobs;
}

/** A small JSON file of the store as it is now, past every cache; null when there is none. */
async function readNote(blobs: ListBlobResultBlob[], pathname: string): Promise<string | null> {
  const blob = blobs.find((b) => b.pathname === pathname);
  if (!blob) return null;
  const res = await fetch(`${blob.url}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not read the current ${pathname} (HTTP ${res.status})`);
  return res.text();
}

async function sha512OfUrl(url: string): Promise<string> {
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`Could not read ${url} (HTTP ${res.status})`);
  const hash = createHash("sha512");
  for await (const chunk of res.body) hash.update(chunk);
  return hash.digest("hex");
}

async function main(): Promise<void> {
  const [tag, dir] = process.argv.slice(2);
  if (!tag || !dir) throw new Error("Usage: bun upload.ts <tag> <dir>");

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not set (add it as a repository secret).");
  }
  const force = process.env.FORCE === "true";

  // Validate everything that can be validated before touching the store.
  const signingKey = loadSigningKey(signingKeyPem);
  const root: { devDependencies?: Record<string, string> } = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  const systems = minSystem(root.devDependencies?.electron);
  const version = parseVersion(tag);
  const names = classifyAssets(readdirSync(dir));
  const files = await Promise.all(
    (Object.keys(names) as Platform[]).map(async (platform) => {
      const path = join(dir, names[platform]);
      return { platform, name: names[platform], file: Bun.file(path), sha512: await sha512OfFile(path) };
    }),
  );

  const existing = await listAll(token);
  const elsewhere = existing.find((b) => new URL(b.url).origin !== STORE_ORIGIN);
  if (elsewhere) throw new Error(`The token opens another store than the one the app trusts (${new URL(elsewhere.url).origin}); nothing was changed`);
  const latestText = await readNote(existing, LATEST_PATHNAME);
  const current: Current | null = latestText === null ? null : currentRefsOf(JSON.parse(latestText));
  const updateText = await readNote(existing, UPDATE_PATHNAME);
  checkDowngrade(version, effectiveVersion(current), force);

  // On a re-run an installer may be there already. The plan skips one of the same size, but update.json is signed over the
  // content of ours, so the one in the store is read once to see that it is the same file.
  const differs = async (blob: ListBlobResultBlob): Promise<boolean> => {
    const ours = files.find((f) => blob.pathname === `${BLOB_PREFIX}${version}/${f.name}` && blob.size === f.file.size);
    return ours !== undefined && (await sha512OfUrl(blob.url)) !== ours.sha512;
  };

  // Throws before anything is deleted or uploaded when the plan cannot stay under the limit.
  const plan = planUpload({
    version,
    current,
    blobs: await Promise.all(existing.map(async (b) => ({ pathname: b.pathname, size: b.size, differs: await differs(b) }))),
    files: files.map((f) => ({ platform: f.platform, name: f.name, size: f.file.size })),
    updateRefs: updateText === null ? [] : updateRefsOf(updateText),
  });
  console.log(`plan: ${plan.mode}, peak ${(plan.peakBytes / 1048576).toFixed(0)} MB`);

  const urls = new Map(existing.map((b) => [b.pathname, b.url]));
  const urlOf = (pathname: string): string => {
    const url = urls.get(pathname);
    if (!url) throw new Error(`No url known for ${pathname}`);
    return url;
  };
  const putNote = (pathname: string, text: string) =>
    put(pathname, text, {
      access: "public",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      cacheControlMaxAge: LATEST_CACHE_SECONDS,
      token,
    });
  const assetOf = (platform: Platform, pathname: string): UpdateAsset => {
    const f = files.find((x) => x.platform === platform);
    if (!f) throw new Error(`No file for ${platform}`);
    return { url: urlOf(pathname), size: f.file.size, sha512: f.sha512, minSystem: systems[platform] };
  };
  const now = new Date();
  const io: PlanIo = {
    upload: async (step) => {
      const f = files.find((x) => x.platform === step.platform);
      if (!f) throw new Error(`No file for ${step.platform}`);
      const blob = await put(step.pathname, f.file, {
        access: "public",
        addRandomSuffix: false,
        allowOverwrite: true,
        multipart: true,
        contentType: CONTENT_TYPES[f.platform],
        token,
      });
      urls.set(blob.pathname, blob.url);
      console.log(`uploaded ${blob.pathname}`);
    },
    publish: async (step) => {
      const latest = buildLatest({ version: step.version, mac: urlOf(step.mac), win: urlOf(step.win), now });
      await putNote(LATEST_PATHNAME, JSON.stringify(latest));
      console.log(`published ${LATEST_PATHNAME} for ${step.version} (mac ${step.mac}, win ${step.win})`);
    },
    publishUpdate: async (step) => {
      const manifest = { version: step.version, publishedAt: now.toISOString(), mac: assetOf("mac", step.mac), win: assetOf("win", step.win) };
      const blob = await putNote(UPDATE_PATHNAME, signUpdate(manifest, signingKey));
      urls.set(blob.pathname, blob.url);
      console.log(`published ${UPDATE_PATHNAME} for ${step.version}`);
    },
    withdrawUpdate: async () => {
      await del(urlOf(UPDATE_PATHNAME), { token });
      console.log(`withdrew ${UPDATE_PATHNAME} until the new version is complete`);
    },
    remove: async (pathnames) => {
      await del(pathnames.map(urlOf), { token });
      for (const p of pathnames) console.log(`deleted ${p}`);
    },
    sleep: async (ms) => {
      console.log(`waiting ${ms / 1000} s for cached copies of latest.json and update.json to expire`);
      await new Promise((resolve) => setTimeout(resolve, ms));
    },
  };
  await executePlan(plan, io);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : "upload failed");
  process.exit(1);
});
