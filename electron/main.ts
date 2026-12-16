import { app, BrowserWindow, dialog, ipcMain, net, shell } from "electron";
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
import { CH, type UpdateState } from "./ipc";
import { extractFramePack } from "./framePack";
import { createBatchSlot } from "./batchSlot";
import { createQuitTasks, createWillQuit } from "./shutdown";
import { createWindowSend } from "./windowSend";
import { devServerUrl, keepFirstInstance } from "./startup";
import { createUpdateLog } from "./updateLog";
import { createUpdater, type Updater } from "./updater";
import { cleanUpdates } from "../src/node/update/download";
import { macInstaller, winInstaller } from "../src/node/update/installer";
import { bundleOf, cleanMacLeftovers } from "../src/node/update/macInstall";

const backends = createBackends();
const previews = createPreviews(backends);
// One batch at a time. A batch can mix clips and stills, so aborting one reaches
// both backends: whichever is idle has nothing to kill.
const batchSlot = createBatchSlot(() => {
  backends.video.cancel();
  backends.photo.cancel();
});
let win: BrowserWindow | null = null;

const firstInstance = keepFirstInstance(app, () => win);

// Loaded only when it is used, so its path is read late: see `beforeSwap`.
const loadExiftool = () => import("exiftool-vendored");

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
  const devUrl = devServerUrl(app, process.env);
  if (devUrl) win.loadURL(devUrl);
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

/** The public site: where the installers can be had by hand. */
const SITE_URL = "https://uniquemedia.asmlk.dev";
const FIRST_UPDATE_CHECK_MS = 10_000;
const UPDATE_CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

const updatesDir = join(app.getPath("userData"), "updates");
const updateLog = createUpdateLog(join(app.getPath("userData"), "update.log"));

/** The app's own update. Only a packaged app has something to replace; the
 *  store's address and the key are constants of the modules, not settings. */
function createAppUpdater(): Updater | null {
  if (!app.isPackaged || (process.platform !== "darwin" && process.platform !== "win32")) return null;
  const mac = process.platform === "darwin";
  const exePath = app.getPath("exe");
  return createUpdater({
    currentVersion: app.getVersion(),
    systemVersion: process.getSystemVersion(),
    platform: mac ? "mac" : "win",
    updatesDir,
    log: updateLog,
    // Chromium's network stack rather than Node's: it follows the system's
    // proxy settings and certificates. The file is written by us, so macOS puts
    // no quarantine mark on it.
    fetch: (url, init) => net.fetch(url, init),
    batch: batchSlot,
    installer: mac
      ? macInstaller({
          exePath,
          pid: process.pid,
          // The quit ends exiftool through this module. Electron keeps the old
          // app.asar open, but a module read for the first time after the swap
          // should not depend on that.
          beforeSwap: () => loadExiftool().catch(() => {}),
        })
      : winInstaller({ exePath }),
    openFile: async (path) => {
      const problem = await shell.openPath(path);
      if (problem !== "") throw new Error(problem);
    },
    send: (state) => send(CH.evtUpdate, state),
    quit: () => app.quit(),
  });
}
const updater = createAppUpdater();

ipcMain.handle(CH.updateState, (): UpdateState => updater?.state() ?? { kind: "none" });
// Not awaited: it takes as long as the download, and the strip hears every step.
ipcMain.handle(CH.updateInstall, () => { void updater?.install(); });
ipcMain.handle(CH.updateLater, () => updater?.later());
ipcMain.handle(CH.listOpen, (_e, open: unknown) => updater?.setListOpen(open === true));
ipcMain.handle(CH.openSite, () => shell.openExternal(SITE_URL));

/** Removes what the update before this start has left, then looks for the next
 *  one: in this order, so that the cleaning never meets a new download. */
async function startUpdates(active: Updater): Promise<void> {
  if (process.platform === "darwin") await cleanMacLeftovers(bundleOf(app.getPath("exe")), updatesDir, updateLog);
  await cleanUpdates(updatesDir, app.getVersion(), updateLog);
  setTimeout(() => void active.check(), FIRST_UPDATE_CHECK_MS);
  setInterval(() => void active.check(), UPDATE_CHECK_EVERY_MS);
}

app.whenReady().then(() => {
  if (!firstInstance) return; // on its way out
  createWindow();
  // Both backends spawn the same two static binaries; warming them here is what
  // keeps Gatekeeper's first-launch check off the user's first Run.
  backends.video.warmup().catch(() => {});
  backends.photo.warmup().catch(() => {});
  loadExiftool().then((m) => m.exiftool.version()).catch(() => {});
  if (updater !== null) void startUpdates(updater);
});
// Closing the window quits, on macOS too. A process left behind there with no
// window outlives an update: macOS answers a click on the new version by waking
// the old process, so the old one keeps opening until it is quit by hand. A
// running batch is stopped by the quit tasks below.
app.on("window-all-closed", () => app.quit());
// Electron does not wait for an async will-quit handler: the quit is held back
// while the running batch is stopped and its unfinished files removed, the
// previews' ffmpeg is stopped and its temp folders are removed, exiftool shuts
// down (after the batch, which uses it) and a half-done download is removed,
// then asked for again.
app.on(
  "will-quit",
  createWillQuit({
    tasks: createQuitTasks({
      previews,
      batch: batchSlot,
      exiftool: { end: async () => (await loadExiftool()).exiftool.end() },
      update: { close: async () => updater?.close() },
    }),
    quit: () => app.quit(),
    timeoutMs: 8000,
  })
);
