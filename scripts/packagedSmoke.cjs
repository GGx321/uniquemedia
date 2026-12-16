// Run BY the packaged app's own executable with ELECTRON_RUN_AS_NODE=1 (no
// window opens): scripts/checkPackagedApp.ts starts it. argv[2] is the path of
// the packaged app.asar. It resolves ffmpeg-static, @ffprobe-installer/ffprobe and
// exiftool-vendored from INSIDE that archive and swaps `app.asar` for
// `app.asar.unpacked` in the binary paths, exactly as src/node/ffmpegRun.ts
// and electron/main.ts do, then runs each tool once and prints one JSON line.
// It also checks one Ed25519 signature: Electron's crypto is not Node's own, and
// without it no update would ever be accepted (src/node/update/manifest.ts).
const { createPublicKey, verify } = require("node:crypto");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, statSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");

const asar = process.argv[2];
if (!asar) throw new Error("usage: packagedSmoke.cjs <path to app.asar>");
const fromAsar = createRequire(path.join(asar, "package.json"));
const unpacked = (p) => p.replace("app.asar", "app.asar.unpacked");

// RFC 8032, section 7.1, test 2: a public key, a message and its signature.
function checksEd25519() {
  const spki = "302a300506032b6570032100" + "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";
  const signature = Buffer.from(
    "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da" +
    "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00",
    "hex",
  );
  const key = createPublicKey({ key: Buffer.from(spki, "hex"), format: "der", type: "spki" });
  return verify(null, Buffer.from("72", "hex"), key, signature) && !verify(null, Buffer.from("73", "hex"), key, signature);
}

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
      ed25519: checksEd25519(),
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
