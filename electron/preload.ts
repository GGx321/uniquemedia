import { contextBridge, ipcRenderer, webUtils } from "electron";
import { CH, type Api } from "./ipc";

const api: Api = {
  setLang: (lang) => ipcRenderer.invoke(CH.setLang, lang),
  pickFiles: () => ipcRenderer.invoke(CH.pickFiles),
  pickCover: () => ipcRenderer.invoke(CH.pickCover),
  getDroppedPath: (file) => webUtils.getPathForFile(file),
  pickBanner: () => ipcRenderer.invoke(CH.pickBanner),
  inspectFiles: (paths) => ipcRenderer.invoke(CH.inspectFiles, paths),
  previewSource: (path) => ipcRenderer.invoke(CH.previewSource, path),
  previewBanner: (path) => ipcRenderer.invoke(CH.previewBanner, path),
  previewCancel: (kind) => ipcRenderer.invoke(CH.previewCancel, kind),
  previewBackgrounds: () => ipcRenderer.invoke(CH.previewBackgrounds),
  posterFrame: (path) => ipcRenderer.invoke(CH.posterFrame, path),
  chooseOutDir: () => ipcRenderer.invoke(CH.chooseOutDir),
  start: (req) => ipcRenderer.invoke(CH.start, req),
  startMeta: (req) => ipcRenderer.invoke(CH.startMeta, req),
  cancel: () => ipcRenderer.invoke(CH.cancel),
  openFile: (path) => ipcRenderer.invoke(CH.openFile, path),
  revealInFolder: (path) => ipcRenderer.invoke(CH.reveal, path),
  updateState: () => ipcRenderer.invoke(CH.updateState),
  updateInstall: () => ipcRenderer.invoke(CH.updateInstall),
  updateLater: () => ipcRenderer.invoke(CH.updateLater),
  setListOpen: (open) => ipcRenderer.invoke(CH.listOpen, open),
  openSite: () => ipcRenderer.invoke(CH.openSite),
  onBatchProgress: (cb) => ipcRenderer.on(CH.evtProgress, (_e, p) => cb(p)),
  onCopyDone: (cb) => ipcRenderer.on(CH.evtCopyDone, (_e, c) => cb(c)),
  onCopyError: (cb) => ipcRenderer.on(CH.evtCopyError, (_e, x) => cb(x)),
  onPostPass: (cb) => ipcRenderer.on(CH.evtPostPass, (_e, p) => cb(p)),
  onBatchDone: (cb) => ipcRenderer.on(CH.evtBatchDone, (_e, s) => cb(s)),
  onError: (cb) => ipcRenderer.on(CH.evtError, (_e, x) => cb(x)),
  onUpdateState: (cb) => ipcRenderer.on(CH.evtUpdate, (_e, s) => cb(s)),
};

contextBridge.exposeInMainWorld("api", api);
