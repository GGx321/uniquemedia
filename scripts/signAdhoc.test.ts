import { afterAll, expect, test } from "bun:test";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { FFPROBE } from "../src/node/ffmpegRun";

const hook: unknown = createRequire(import.meta.url)("./sign-adhoc.cjs").default;

const dir = mkdtempSync(join(tmpdir(), "sign-adhoc-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Demo</string>
<key>CFBundleIdentifier</key><string>test.sign.adhoc</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`;

// The whole hook on a real little bundle: a test of its parts alone stayed green
// while the hook itself called a function that no longer existed.
test.skipIf(process.platform !== "darwin")("signs a bundle and lets every user run its helpers", async () => {
  if (typeof hook !== "function") throw new Error("sign-adhoc.cjs has no default export");
  const contents = join(dir, "Demo.app", "Contents");
  const tools = join(contents, "Resources", "app.asar.unpacked", "node_modules", "tool");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  mkdirSync(tools, { recursive: true });
  writeFileSync(join(contents, "Info.plist"), PLIST);
  copyFileSync(FFPROBE, join(contents, "MacOS", "Demo"));
  chmodSync(join(contents, "MacOS", "Demo"), 0o755);
  // As the packages' install scripts leave them: the owner's bit only, or none.
  for (const [name, mode] of [["ffprobe", 0o744], ["bare", 0o644]] as const) {
    copyFileSync(FFPROBE, join(tools, name));
    chmodSync(join(tools, name), mode);
  }
  writeFileSync(join(tools, "README.md"), "not a binary");

  await hook({ electronPlatformName: "darwin", appOutDir: dir, packager: { appInfo: { productFilename: "Demo" } } });

  const mode = (name: string) => statSync(join(tools, name)).mode & 0o777;
  expect(mode("ffprobe")).toBe(0o755);
  expect(mode("bare")).toBe(0o755);
  expect(mode("README.md") & 0o111).toBe(0);
});
