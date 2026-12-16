// CI guard for the packaged uniquifier (electron-builder.yml). Run it after
// electron-builder, on each OS:
//
//   bun scripts/checkPackagedApp.ts release/mac-arm64/uniquemedia.app --platform darwin --arch arm64
//   bun scripts/checkPackagedApp.ts release/win-unpacked --platform win32 --arch x64
//
// 1. Content: only this OS and CPU's ffprobe (right CPU, executable); only the packages main.js and
//    preload.mjs load at run time (no Studio dependencies, nothing the renderer
//    bundle already holds); nothing main.js imports is missing.
// 2. Smoke: runs the packaged executable with ELECTRON_RUN_AS_NODE=1 (no
//    window) on scripts/packagedSmoke.cjs, which uses ffmpeg, ffprobe and
//    exiftool from inside app.asar.
// 3. Prints the size of the app and of the installers next to it.
//
// Every problem is collected and printed as one line; the exit code is 1 if
// there was any. The ALLOWED list below must agree with the single
// `!node_modules/!(...)` pattern in electron-builder.yml: if the yml is too
// narrow this says "missing", if it is too wide this says "unwanted".
import { builtinModules } from "node:module";
import { readdirSync, readFileSync, lstatSync, statSync, openSync, readSync, closeSync, existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { minSystem } from "./landing/minSystem";
import { runTool } from "../src/node/update/tools";

type Platform = "darwin" | "win32";

const RUNTIME_PACKAGES = [
  "ffmpeg-static",
  "@ffprobe-installer/ffprobe",
  "exiftool-vendored",
  // exiftool-vendored's own run-time dependencies. Its `@types/luxon` is types only.
  "batch-cluster",
  "luxon",
  "he",
  "@photostructure/tz-lookup",
];
const EXIFTOOL_BINARY_PACKAGE: Record<Platform, string> = {
  darwin: "exiftool-vendored.pl",
  win32: "exiftool-vendored.exe",
};
const EXIFTOOL_FOREIGN_PACKAGE: Record<Platform, string> = {
  darwin: "exiftool-vendored.exe",
  win32: "exiftool-vendored.pl",
};
// Declared in `dependencies`, but only used while installing: ffmpeg-static
// downloads its binary with these. Never required at run time.
const INSTALL_ONLY_DEPENDENCIES: Record<string, ReadonlySet<string>> = {
  "ffmpeg-static": new Set(["@derhuerst/http-basic", "env-paths", "https-proxy-agent", "progress"]),
};
const REQUIRED_APP_FILES = ["package.json", "out/main/main.js", "out/preload/preload.mjs", "out/renderer/index.html"];
// Folders the app reads at run time that must not ship empty: the renderer's
// own assets and the frame-mode backgrounds that main.ts extracts.
const REQUIRED_APP_FOLDERS = ["out/renderer/assets", "out/renderer/frame-backgrounds"];
const BUNDLES_WITH_EXTERNAL_IMPORTS = ["out/main/main.js", "out/preload/preload.mjs"];
const UNWANTED_HINTS: [RegExp, string][] = [
  [/^(onnxruntime-|@jsquash\/|flatbuffers|protobufjs|@protobufjs\/|guid-typescript)/, "Studio dependency"],
  [/^(react|react-dom|scheduler|@fontsource)/, "already inside the renderer bundle"],
];

const problems: string[] = [];
const fail = (message: string): void => {
  problems.push(message);
};

// ---------- arguments ----------

function parseArgs(argv: string[]): { appPath: string; platform: Platform; arch: string; installersDir: string } {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg.startsWith("--")) flags.set(arg.slice(2), argv[++i] ?? "");
    else positional.push(arg);
  }
  const appPath = positional[0];
  if (!appPath) {
    throw new Error("usage: bun scripts/checkPackagedApp.ts <app dir> [--platform darwin|win32] [--arch arm64|x64] [--installers <dir>]");
  }
  const platformFlag = flags.get("platform") ?? (appPath.endsWith(".app") ? "darwin" : "win32");
  if (platformFlag !== "darwin" && platformFlag !== "win32") throw new Error(`--platform must be darwin or win32, got "${platformFlag}"`);
  return {
    appPath: resolve(appPath),
    platform: platformFlag,
    arch: flags.get("arch") ?? "x64",
    installersDir: resolve(flags.get("installers") ?? "release"),
  };
}

// ---------- reading app.asar (header JSON + file data), no Electron needed ----------

type AsarEntry = { unpacked: boolean; size: number; offset: number };
type AsarNode = { files?: Record<string, AsarNode>; size?: number; offset?: string; unpacked?: boolean };
const asarNodeSchema: z.ZodType<AsarNode> = z.lazy(() =>
  z.object({
    files: z.record(z.string(), asarNodeSchema).optional(),
    size: z.number().optional(),
    offset: z.string().optional(),
    unpacked: z.boolean().optional(),
  }),
);

class Asar {
  readonly entries = new Map<string, AsarEntry>();
  private readonly dataStart: number;
  constructor(readonly file: string) {
    const fd = openSync(file, "r");
    try {
      const prefix = Buffer.alloc(16);
      readSync(fd, prefix, 0, 16, 0);
      const headerPickleSize = prefix.readUInt32LE(4);
      const jsonLength = prefix.readUInt32LE(12);
      const json = Buffer.alloc(jsonLength);
      readSync(fd, json, 0, jsonLength, 16);
      this.dataStart = 8 + headerPickleSize;
      const root = asarNodeSchema.parse(JSON.parse(json.toString("utf8")));
      this.walk(root, "");
    } finally {
      closeSync(fd);
    }
  }
  private walk(node: AsarNode, prefix: string): void {
    for (const [name, child] of Object.entries(node.files ?? {})) {
      const path = `${prefix}/${name}`;
      if (child.files) this.walk(child, path);
      else this.entries.set(path.slice(1), { unpacked: child.unpacked === true, size: child.size ?? 0, offset: Number(child.offset ?? 0) });
    }
  }
  /** Contents of a file, read from the archive or, for unpacked entries, from app.asar.unpacked. */
  read(path: string): Buffer | null {
    const entry = this.entries.get(path);
    if (!entry) return null;
    if (entry.unpacked) {
      const real = join(`${this.file}.unpacked`, path);
      return existsSync(real) ? readFileSync(real) : null;
    }
    const fd = openSync(this.file, "r");
    try {
      const buf = Buffer.alloc(entry.size);
      readSync(fd, buf, 0, entry.size, this.dataStart + entry.offset);
      return buf;
    } finally {
      closeSync(fd);
    }
  }
}

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = lstatSync(full);
    if (stat.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function totalBytes(dir: string): number {
  return walkFiles(dir).reduce((sum, file) => sum + lstatSync(file).size, 0);
}

const mb = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`;

// ---------- packages ----------

/** Every `node_modules/<name>` on a path, at any depth, as package names (scoped included). */
function packageNamesIn(path: string): string[] {
  const parts = path.split("/");
  const names: string[] = [];
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] !== "node_modules") continue;
    const first = parts[i + 1];
    if (!first) continue;
    names.push(first.startsWith("@") ? `${first}/${parts[i + 2] ?? ""}` : first);
  }
  return names;
}

function externalImports(source: string): Set<string> {
  const found = new Set<string>();
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["']([^"'./][^"']*)["']/g;
  for (const match of source.matchAll(re)) {
    const spec = match[1] ?? "";
    if (spec.startsWith("node:") || spec === "electron" || builtinModules.includes(spec.split("/")[0] ?? "")) continue;
    const parts = spec.split("/");
    found.add(spec.startsWith("@") ? `${parts[0]}/${parts[1]}` : (parts[0] ?? spec));
  }
  return found;
}

const packageJsonSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
});

/** The installer package that holds this build's ffprobe; the others are optional dependencies of another OS or CPU. */
const ffprobePackageName = (platform: Platform, arch: string): string => `@ffprobe-installer/${platform}-${arch}`;

function checkPackages(asar: Asar, unpackedRoot: string, platform: Platform, arch: string): void {
  const present = new Set<string>();
  for (const path of asar.entries.keys()) for (const name of packageNamesIn(path)) present.add(name);
  // Files that exist only outside the archive (nothing should, but a stray one is still shipped).
  if (existsSync(unpackedRoot)) {
    for (const file of walkFiles(unpackedRoot)) {
      for (const name of packageNamesIn(relative(unpackedRoot, file).split(sep).join("/"))) present.add(name);
    }
  }

  const ffprobePackage = ffprobePackageName(platform, arch);
  const allowed = new Set([...RUNTIME_PACKAGES, EXIFTOOL_BINARY_PACKAGE[platform], ffprobePackage]);
  const unwanted = new Map<string, string[]>();
  for (const name of [...present].sort()) {
    if (allowed.has(name)) continue;
    let reason = UNWANTED_HINTS.find(([re]) => re.test(name))?.[1] ?? "not used at run time";
    if (name.startsWith("@ffprobe-installer/")) reason = `the ffprobe of another OS or CPU, this build is ${platform}/${arch}`;
    if (name === EXIFTOOL_FOREIGN_PACKAGE[platform]) reason = `the exiftool of the other OS, this build is ${platform}`;
    unwanted.set(reason, [...(unwanted.get(reason) ?? []), name]);
  }
  for (const [reason, names] of unwanted) fail(`unwanted packages in the app (${reason}): ${names.join(", ")}`);
  if (unwanted.size > 0) fail("if main.js now needs one of them, add it to RUNTIME_PACKAGES in scripts/checkPackagedApp.ts and to the node_modules pattern in electron-builder.yml");
  for (const name of allowed) {
    if (!present.has(name)) fail(`missing package: ${name} is needed at run time but is not in the app`);
  }

  // Everything main.js and preload.mjs import from outside must be there.
  for (const bundle of BUNDLES_WITH_EXTERNAL_IMPORTS) {
    const source = asar.read(bundle)?.toString("utf8");
    if (source === undefined) continue; // reported as a missing file
    for (const name of externalImports(source)) {
      if (!present.has(name)) fail(`missing package: ${bundle} imports "${name}", which is not in the app`);
    }
  }

  // And the run-time dependencies of what is there (install-only ones are skipped).
  for (const name of allowed) {
    const raw = asar.read(`node_modules/${name}/package.json`);
    if (!raw) continue;
    const dependencies = packageJsonSchema.parse(JSON.parse(raw.toString("utf8"))).dependencies ?? {};
    for (const dep of Object.keys(dependencies)) {
      if (dep.startsWith("@types/") || INSTALL_ONLY_DEPENDENCIES[name]?.has(dep)) continue;
      if (!present.has(dep)) fail(`missing package: ${name} depends on "${dep}", which is not in the app`);
    }
  }
}

// ---------- binaries ----------

function checkFfprobe(asar: Asar, appPath: string, platform: Platform, arch: string): void {
  const expected = `node_modules/${ffprobePackageName(platform, arch)}/${platform === "win32" ? "ffprobe.exe" : "ffprobe"}`;
  const found = new Set<string>();
  for (const path of asar.entries.keys()) if (/(^|\/)ffprobe(\.exe)?$/.test(path)) found.add(path);
  const unpackedRoot = `${asar.file}.unpacked`;
  if (existsSync(unpackedRoot)) {
    for (const file of walkFiles(unpackedRoot)) {
      const path = relative(unpackedRoot, file).split(sep).join("/");
      if (/(^|\/)ffprobe(\.exe)?$/.test(path)) found.add(path);
    }
  }
  // Anywhere else in the app (next to the executable, in extra resources).
  for (const file of walkFiles(appPath)) {
    if (file.startsWith(asar.file) || file.startsWith(unpackedRoot)) continue;
    if (/(^|[\\/])ffprobe(\.exe)?$/.test(file)) found.add(relative(appPath, file));
  }
  if (!found.has(expected)) fail(`missing ffprobe for ${platform}/${arch}: ${expected}`);
  for (const path of [...found].sort()) {
    if (path !== expected) fail(`foreign ffprobe in the app: ${path} (this build is ${platform}/${arch})`);
  }
  const entry = asar.entries.get(expected);
  if (entry && !entry.unpacked) fail(`${expected} is packed inside app.asar; a binary cannot run from there (asarUnpack)`);
  // The tarball ships the file as 0644 and only the package's postinstall sets
  // the execute bit, for its owner alone (-rwxr--r--); bun runs it for
  // trustedDependencies only. Another user of the same Mac gets EACCES from
  // that, so the bit is required for group and others too (sign-adhoc.cjs sets it).
  checkRunnableByAll(`${asar.file}.unpacked`, expected, platform);
}

/** A helper binary every user of the Mac can run, not only whoever installed it. */
function checkRunnableByAll(unpackedRoot: string, rel: string, platform: Platform): void {
  const real = join(unpackedRoot, rel);
  if (platform === "win32" || !existsSync(real)) return;
  const mode = statSync(real).mode & 0o777;
  if ((mode & 0o111) !== 0o111) {
    fail(`${rel} is mode ${mode.toString(8)}, not executable for user, group and others (trustedDependencies in package.json must list its package, and scripts/sign-adhoc.cjs must set 755)`);
  }
}

/** CPU of an executable: Mach-O cputype or PE machine, or null if it is neither. */
function executableCpu(file: string): string | null {
  const head = Buffer.alloc(4096);
  const fd = openSync(file, "r");
  try {
    readSync(fd, head, 0, 4096, 0);
  } finally {
    closeSync(fd);
  }
  if (head.readUInt32LE(0) === 0xfeedfacf) {
    const cpu = head.readUInt32LE(4);
    return cpu === 0x0100000c ? "arm64" : cpu === 0x01000007 ? "x64" : `mach-o cputype ${cpu.toString(16)}`;
  }
  if (head.readUInt16LE(0) === 0x5a4d) {
    const pe = head.readUInt32LE(0x3c);
    const fdPe = openSync(file, "r");
    try {
      const machine = Buffer.alloc(2);
      readSync(fdPe, machine, 0, 2, pe + 4);
      const m = machine.readUInt16LE(0);
      return m === 0x8664 ? "x64" : m === 0xaa64 ? "arm64" : m === 0x14c ? "ia32" : `pe machine ${m.toString(16)}`;
    } finally {
      closeSync(fdPe);
    }
  }
  return null;
}

// A binary of the wrong CPU is the failure that hid for so long: the old
// ffprobe in an "arm64" folder was x86-64 and only ran through Rosetta.
function checkBinaryCpu(asar: Asar, name: string, rel: string, platform: Platform, arch: string): void {
  const file = join(`${asar.file}.unpacked`, rel);
  if (!existsSync(file)) return fail(`missing ${name} binary: ${rel}`);
  const cpu = executableCpu(file);
  if (cpu !== arch) fail(`${name} binary is ${cpu ?? "not an executable"}, this build is ${platform}/${arch}`);
}

// ---------- minimum system ----------

/** update.json tells older systems not to offer this version; what it says must be what the app needs. */
async function checkMinSystem(appPath: string, platform: Platform): Promise<void> {
  const root = z.object({ devDependencies: z.record(z.string(), z.string()) })
    .parse(JSON.parse(readFileSync(resolve(import.meta.dir, "..", "package.json"), "utf8")));
  try {
    const { mac } = minSystem(root.devDependencies.electron);
    if (platform !== "darwin") return;
    const plist = join(appPath, "Contents", "Info.plist");
    const { stdout } = await runTool("/usr/bin/plutil", ["-extract", "LSMinimumSystemVersion", "raw", "-o", "-", plist], { ms: 10_000 });
    if (stdout !== mac) fail(`the app needs macOS ${stdout}, scripts/landing/minSystem.ts says ${mac}`);
  } catch (err) {
    fail(String(err));
  }
}

// ---------- smoke ----------

const smokeSchema = z.object({
  ffmpeg: z.string(),
  ffprobe: z.string(),
  clipBytes: z.number(),
  durationSec: z.number(),
  exiftoolVersion: z.string(),
  ed25519: z.boolean(),
});

async function smoke(executable: string, asarFile: string): Promise<void> {
  const script = resolve(import.meta.dir, "packagedSmoke.cjs");
  const child = Bun.spawn([executable, script, asarFile], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 180_000,
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (code !== 0) return fail(`smoke: the packaged app exited with ${code} (${child.signalCode ?? "no signal"}): ${stderr.trim().split("\n").slice(0, 4).join(" | ")}`);
  const line = stdout.trim().split("\n").at(-1) ?? "";
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return fail(`smoke: the last line of output is not JSON: ${line.slice(0, 200)}`);
  }
  const parsed = smokeSchema.safeParse(json);
  if (!parsed.success) return fail(`smoke: unexpected output: ${line}`);
  const r = parsed.data;
  if (!r.ffmpeg.includes("app.asar.unpacked") || !r.ffprobe.includes("app.asar.unpacked")) fail(`smoke: a binary did not resolve into app.asar.unpacked: ${r.ffmpeg}, ${r.ffprobe}`);
  if (r.clipBytes <= 0) fail("smoke: ffmpeg wrote an empty clip");
  if (!(r.durationSec > 0.8 && r.durationSec < 1.3)) fail(`smoke: ffprobe read a duration of ${r.durationSec} s from a 1 s clip`);
  if (!/^\d+\.\d+/.test(r.exiftoolVersion)) fail(`smoke: exiftool reported the version "${r.exiftoolVersion}"`);
  if (!r.ed25519) fail("smoke: the app's crypto does not check an Ed25519 signature rightly, so no update would be accepted");
  console.log(`smoke ok: ffmpeg made a ${r.clipBytes}-byte clip, ffprobe read ${r.durationSec} s, exiftool ${r.exiftoolVersion}`);
}

// ---------- main ----------

const { appPath, platform, arch, installersDir } = parseArgs(process.argv.slice(2));
const resourcesDir = platform === "darwin" ? join(appPath, "Contents", "Resources") : join(appPath, "resources");
const asarFile = join(resourcesDir, "app.asar");
const executable = platform === "darwin" ? join(appPath, "Contents", "MacOS", "uniquemedia") : join(appPath, "uniquemedia.exe");

if (!existsSync(asarFile)) {
  console.error(`check failed: no app.asar at ${asarFile}`);
  process.exit(1);
}

const asar = new Asar(asarFile);
for (const file of REQUIRED_APP_FILES) {
  if (!asar.entries.has(file)) fail(`missing file in app.asar: ${file}`);
}
for (const folder of REQUIRED_APP_FOLDERS) {
  if (![...asar.entries.keys()].some((path) => path.startsWith(`${folder}/`))) fail(`no files in app.asar under ${folder}`);
}
await checkMinSystem(appPath, platform);
checkPackages(asar, `${asarFile}.unpacked`, platform, arch);
checkFfprobe(asar, appPath, platform, arch);
const exe = platform === "win32" ? ".exe" : "";
checkBinaryCpu(asar, "ffmpeg", `node_modules/ffmpeg-static/ffmpeg${exe}`, platform, arch);
checkRunnableByAll(`${asarFile}.unpacked`, `node_modules/ffmpeg-static/ffmpeg${exe}`, platform);
checkBinaryCpu(asar, "ffprobe", `node_modules/${ffprobePackageName(platform, arch)}/ffprobe${exe}`, platform, arch);

console.log(`app: ${mb(totalBytes(appPath))} (${appPath}); app.asar ${mb(lstatSync(asarFile).size)}, app.asar.unpacked ${existsSync(`${asarFile}.unpacked`) ? mb(totalBytes(`${asarFile}.unpacked`)) : "none"}`);
if (existsSync(installersDir)) {
  for (const name of readdirSync(installersDir).sort()) {
    if (/\.(dmg|exe)$/.test(name)) console.log(`installer: ${name} ${mb(lstatSync(join(installersDir, name)).size)}`);
  }
}

if (!existsSync(executable)) fail(`missing executable: ${executable}`);
else await smoke(executable, asarFile);

if (problems.length > 0) {
  console.error(`\npackaged app check FAILED (${problems.length}):`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log("packaged app check passed");
