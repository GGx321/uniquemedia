// electron-builder afterPack hook.
//
// Without a Developer ID certificate electron-builder skips signing entirely,
// which leaves the Electron binary with its original linker-signed signature
// while the bundle around it has changed. macOS then refuses to launch the app
// with "the file is damaged" instead of the usual unidentified-developer
// prompt. An ad-hoc signature over the finished bundle keeps it launchable.
//
// This is not a substitute for Developer ID signing plus notarization: a
// downloaded ad-hoc build still needs the quarantine flag cleared or an
// explicit "Open Anyway" from the user.

const { execFileSync } = require("node:child_process");
const { chmodSync, closeSync, openSync, readdirSync, readSync } = require("node:fs");
const path = require("node:path");

// Read from the file itself, not from `file` and not from the permission bits:
// the package's own postinstall leaves ffprobe as -rwxr--r--, and a search that
// asked for any execute bit would have passed over it unsigned.
const MACH_O_MAGICS = new Set([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca]);

function isMachO(file) {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    return readSync(fd, head, 0, 4, 0) === 4 && MACH_O_MAGICS.has(head.readUInt32BE(0));
  } finally {
    closeSync(fd);
  }
}

function collectMachO(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      collectMachO(full, found);
      continue;
    }
    if (entry.isFile() && isMachO(full)) found.push(full);
  }
  return found;
}

// Another user of the same Mac runs these too; with only the owner's execute bit
// they get EACCES and no file opens.
function makeRunnableByAll(files) {
  for (const file of files) chmodSync(file, 0o755);
}

function sign(target) {
  execFileSync("codesign", ["--force", "--sign", "-", target], { stdio: "inherit" });
}


exports.default = async function signAdHoc(context) {
  if (context.electronPlatformName !== "darwin") return;

  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
  );
  const unpacked = path.join(appPath, "Contents", "Resources", "app.asar.unpacked");

  // Helper binaries shipped outside the asar (ffmpeg, ffprobe, exiftool) run as
  // their own processes, so each one needs its own signature. They must be
  // signed before the bundle, otherwise the bundle seal breaks.
  let unpackedBinaries = [];
  try {
    unpackedBinaries = collectMachO(unpacked);
  } catch (err) {
    // no unpacked resources in this build; anything else (an unreadable file) must not pass for that
    if (err.code !== "ENOENT") throw err;
  }
  makeRunnableByAll(unpackedBinaries);
  for (const binary of unpackedBinaries) sign(binary);

  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], { stdio: "inherit" });
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], {
    stdio: "inherit",
  });

  console.log(`  • ad-hoc signed ${path.basename(appPath)} (${unpackedBinaries.length} helper binaries)`);
};
