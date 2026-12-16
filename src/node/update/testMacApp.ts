import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface TestApp { id?: string; version: string; minSystem?: string; text?: string }

/** A harmless little bundle: its executable is a copy of /usr/bin/true. */
export function makeApp(path: string, app: TestApp): string {
  mkdirSync(join(path, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(path, "Contents", "Resources"), { recursive: true });
  writeFileSync(
    join(path, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Demo</string>
<key>CFBundleIdentifier</key><string>${app.id ?? "test.update.demo"}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${app.version}</string>
<key>LSMinimumSystemVersion</key><string>${app.minSystem ?? "12.0"}</string>
</dict></plist>`
  );
  copyFileSync("/usr/bin/true", join(path, "Contents", "MacOS", "Demo"));
  writeFileSync(join(path, "Contents", "Resources", "text.txt"), app.text ?? app.version);
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", path], { stdio: "ignore" });
  return path;
}

/** The app in an image like electron-builder's: beside a link to Applications. */
export function makeDmg(folder: string, app: TestApp): string {
  const source = join(folder, "source");
  makeApp(join(source, "Demo.app"), app);
  symlinkSync("/Applications", join(source, "Applications"));
  const dmg = join(folder, "Demo.dmg");
  execFileSync("/usr/bin/hdiutil", ["create", "-quiet", "-srcfolder", source, "-volname", "Demo", "-format", "UDZO", dmg], { stdio: "ignore" });
  return dmg;
}
