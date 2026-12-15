// Run BY the packaged app's own executable with ELECTRON_RUN_AS_NODE=1 (no
// window opens): scripts/checkPackagedApp.ts starts it. argv[2] is the path of
// the packaged app.asar. It resolves ffmpeg-static, @ffprobe-installer/ffprobe and
// exiftool-vendored from INSIDE that archive and swaps `app.asar` for
// `app.asar.unpacked` in the binary paths, exactly as src/node/ffmpegRun.ts
// and electron/main.ts do, then runs each tool once and prints one JSON line.
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const asar = process.argv[2];
if (!asar) throw new Error("usage: packagedSmoke.cjs <path to app.asar>");
const fromAsar = createRequire(path.join(asar, "package.json"));
const unpacked = (p) => p.replace("app.asar", "app.asar.unpacked");

async function main() {
  const ffmpeg = unpacked(fromAsar("ffmpeg-static"));
  const ffprobe = unpacked(fromAsar("@ffprobe-installer/ffprobe").path);
  const { exiftool } = fromAsar("exiftool-vendored");
  const dir = mkdtempSync(path.join(tmpdir(), "uniquemedia-smoke-"));
  try {
    const clip = path.join(dir, "clip.mp4");
    execFileSync(
      ffmpeg,
      ["-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:r=10:d=1", "-c:v", "mpeg4", clip],
      { timeout: 60000 },
    );
    const probed = execFileSync(
      ffprobe,
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", clip],
      { timeout: 60000, encoding: "utf8" },
    );
    const version = await exiftool.version();
    console.log(JSON.stringify({
      ffmpeg,
      ffprobe,
      clipBytes: statSync(clip).size,
      durationSec: Number(probed.trim()),
      exiftoolVersion: String(version),
    }));
  } finally {
    await exiftool.end().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  (err) => { console.error(String(err && err.stack ? err.stack : err)); process.exit(1); },
);
