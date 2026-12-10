import { contextBridge, ipcRenderer, webUtils } from "electron";
import { CH, type Api } from "./ipc";

const api: Api = {
  pickFile: () => ipcRenderer.invoke(CH.pickFile),
  pickFiles: () => ipcRenderer.invoke(CH.pickFiles),
  pickCover: () => ipcRenderer.invoke(CH.pickCover),
  getDroppedPath: (file) => webUtils.getPathForFile(file),
  probe: (path) => ipcRenderer.invoke(CH.probe, path),
  posterFrame: (path) => ipcRenderer.invoke(CH.posterFrame, path),
  chooseOutDir: () => ipcRenderer.invoke(CH.chooseOutDir),
  start: (req) => ipcRenderer.invoke(CH.start, req),
  startMeta: (req) => ipcRenderer.invoke(CH.startMeta, req),
  cancel: () => ipcRenderer.invoke(CH.cancel),
  openFile: (path) => ipcRenderer.invoke(CH.openFile, path),
  revealInFolder: (path) => ipcRenderer.invoke(CH.reveal, path),
  onBatchProgress: (cb) => ipcRenderer.on(CH.evtProgress, (_e, p) => cb(p)),
  onCopyDone: (cb) => ipcRenderer.on(CH.evtCopyDone, (_e, c) => cb(c)),
  onCopyError: (cb) => ipcRenderer.on(CH.evtCopyError, (_e, x) => cb(x)),
  onPostPass: (cb) => ipcRenderer.on(CH.evtPostPass, (_e, p) => cb(p)),
  onBatchDone: (cb) => ipcRenderer.on(CH.evtBatchDone, (_e, s) => cb(s)),
  onError: (cb) => ipcRenderer.on(CH.evtError, (_e, x) => cb(x)),
};

contextBridge.exposeInMainWorld("api", api);
