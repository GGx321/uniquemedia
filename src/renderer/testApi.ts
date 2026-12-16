import type { Api } from "../../electron/ipc";

/** A host that answers nothing, for the tests that drive `App`; each test
 *  overrides the calls it cares about. */
export function makeFakeApi(overrides: Partial<Api> = {}): Api {
  return {
    setLang: async () => {},
    pickFiles: async () => [],
    pickCover: async () => null,
    getDroppedPath: () => "",
    pickBanner: async () => null,
    inspectFiles: async () => [],
    previewSource: async () => ({ error: "no preview in tests" }),
    previewBanner: async () => ({ error: "no preview in tests" }),
    previewCancel: async () => {},
    previewBackgrounds: async () => [],
    posterFrame: async () => null,
    chooseOutDir: async () => "/out",
    start: async () => {},
    startMeta: async () => {},
    cancel: async () => {},
    openFile: async () => {},
    revealInFolder: async () => {},
    updateState: async () => ({ kind: "none" }),
    updateInstall: async () => {},
    updateLater: async () => {},
    setListOpen: async () => {},
    openSite: async () => {},
    onBatchProgress: () => {},
    onCopyDone: () => {},
    onCopyError: () => {},
    onPostPass: () => {},
    onBatchDone: () => {},
    onError: () => {},
    onUpdateState: () => {},
    ...overrides,
  };
}

/** `api.ts` reads `window.api` at import time, so the bridge has to be in
 *  place before App is loaded — and, since test files share one module cache,
 *  another file may have loaded it already with a bridge of its own.
 *  Installing into whatever object it captured serves both orders. */
export function installApi(fake: Api): void {
  Object.assign(globalThis, { __APP_VERSION__: "test" });
  const captured: Api | undefined = window.api;
  if (captured) Object.assign(captured, fake);
  else window.api = fake;
}
