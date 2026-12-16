import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { join } from "node:path";
import { cpus } from "node:os";
import { createBackends } from "../src/node/mediaRoute";
import {
  backgroundNamesForHost,
  createPreviews,
  inspectFilesForHost,
  pickBannerForHost,
  pickCoverForHost,
  posterFrameForHost,
  runBatchForHost,
  runMetadataBatchForHost,
  bannerFilters,
  coverFilters,
  pickerFilters,
  setLangForHost,
} from "./handlers";
import { CH } from "./ipc";
import { extractFramePack } from "./framePack";
import { createBatchSlot } from "./batchSlot";
import { createQuitTasks, createWillQuit } from "./shutdown";
import { createWindowSend } from "./windowSend";

const backends = createBackends();
const previews = createPreviews(backends);
// One batch at a time. A batch can mix clips and stills, so aborting one reaches
// both backends: whichever is idle has nothing to kill.
const batchSlot = createBatchSlot(() => {
  backends.video.cancel();
  backends.photo.cancel();
});
let win: BrowserWindow | null = null;

function createWindow() {
  win = new BrowserWindow({
    // The live preview needs room beside the settings.
    width: 1280,
    height: 820,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: "#0f0f14",
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      // ESM preload (.mjs) only runs in a non-sandboxed renderer; contextIsolation
      // still isolates the bridge, so window.api stays the only exposed surface.
      sandbox: false,
    },
  });
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(join(import.meta.dirname, "../renderer/index.html"));
  win.on("closed", () => { win = null; });
}

const send = createWindowSend(() => win);

ipcMain.handle(CH.setLang, (_e, lang: unknown) => setLangForHost(lang));

// The multi-select dialog of either mode; an empty list means cancelled.
ipcMain.handle(CH.pickFiles, async (): Promise<string[]> => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    filters: pickerFilters(),
  });
  return r.canceled ? [] : r.filePaths;
});

// The cover for the photo first frame: stills only, checked as it is chosen
// so a file the build cannot open is named now rather than at Run.
ipcMain.handle(CH.pickCover, async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: coverFilters(),
  });
  if (r.canceled) return null;
  return pickCoverForHost(r.filePaths[0], backends, (message) => send(CH.evtError, { message }));
});

// The banner for the overlay: videos only, checked as it is chosen like the cover.
ipcMain.handle(CH.pickBanner, async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: bannerFilters(),
  });
  if (r.canceled) return null;
  return pickBannerForHost(r.filePaths[0], backends, (message) => send(CH.evtError, { message }));
});

ipcMain.handle(CH.inspectFiles, (_e, paths: unknown) => inspectFilesForHost(paths, backends));
ipcMain.handle(CH.previewSource, (_e, path: string) => previews.source(path));
ipcMain.handle(CH.previewBanner, (_e, path: string) => previews.banner(path));
ipcMain.handle(CH.previewCancel, (_e, kind: unknown) => previews.cancel(kind));
ipcMain.handle(CH.previewBackgrounds, async () => {
  try {
    return await backgroundNamesForHost(await framePackDir());
  } catch {
    return [];
  }
});

ipcMain.handle(CH.posterFrame, (_e, path: string) => posterFrameForHost(path, backends));
ipcMain.handle(CH.chooseOutDir, async () => {
  const r = await dialog.showOpenDialog({ properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle(CH.openFile, (_e, path: string) => shell.openPath(path));
ipcMain.handle(CH.reveal, (_e, path: string) => shell.showItemInFolder(path));
ipcMain.handle(CH.cancel, () => batchSlot.stop());

/**
 * Where frame mode reads its backgrounds. Unpackaged, the repo's own pack
 * (undefined = the default). Packaged, the pack travels inside the archive as
 * part of the renderer build and is extracted once to a real folder.
 */
async function framePackDir(): Promise<string | undefined> {
  if (!app.isPackaged) return undefined;
  return extractFramePack(
    join(app.getAppPath(), "out", "renderer", "frame-backgrounds"),
    join(app.getPath("userData"), "frame-backgrounds")
  );
}

ipcMain.handle(CH.start, (_e, req: unknown) =>
  // A new batch waits for the one it stopped, so the events of the two never mix.
  batchSlot.run((signal) => runBatchForHost(req, {
    // Extracted only when the batch asks for it: frame mode on and a video in
    // the list. A photo batch never waits on the pack and cannot be stopped by it.
    framePackDir,
    backends,
    send,
    signal,
    nowMs: Date.now,
    concurrency: Math.max(1, cpus().length - 1), // leave one core free
  }))
);

ipcMain.handle(CH.startMeta, (_e, req: unknown) =>
  batchSlot.run((signal) => runMetadataBatchForHost(req, {
    backends,
    send,
    signal,
    nowMs: Date.now,
    concurrency: Math.max(1, cpus().length - 1), // leave one core free
  }))
);

app.whenReady().then(() => {
  createWindow();
  // Both backends spawn the same two static binaries; warming them here is what
  // keeps Gatekeeper's first-launch check off the user's first Run.
  backends.video.warmup().catch(() => {});
  backends.photo.warmup().catch(() => {});
  import("exiftool-vendored").then((m) => m.exiftool.version()).catch(() => {});
});
// macOS keeps the app alive without a window; a click on its Dock icon has to
// bring one back.
app.on("activate", () => { if (win === null) createWindow(); });
app.on("window-all-closed", () => {
  // A batch with no window is one nobody can see or stop (on macOS the app
  // stays alive here), so it stops with its last window. Its cleanup runs on.
  batchSlot.stop();
  if (process.platform !== "darwin") app.quit();
});
// Electron does not wait for an async will-quit handler: the quit is held back
// while the running batch is stopped and its unfinished files removed, the
// previews' ffmpeg is stopped and its temp folders are removed, and exiftool
// shuts down (after the batch, which uses it), then asked for again.
app.on(
  "will-quit",
  createWillQuit({
    tasks: createQuitTasks({
      previews,
      batch: batchSlot,
      exiftool: { end: async () => (await import("exiftool-vendored")).exiftool.end() },
    }),
    quit: () => app.quit(),
    timeoutMs: 8000,
  })
);
