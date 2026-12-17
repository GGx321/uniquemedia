import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "./api";
import type { MetaOptions, UniqueStartRequest } from "../../electron/ipc";
import {
  SettingsPanel,
  batchOptions,
  initialSettings,
  settingsToOptions,
  withBanner,
  type SettingsState,
} from "./components/SettingsPanel";
import { CopyQueue } from "./components/CopyQueue";
import { BatchProgress } from "./components/BatchProgress";
import { ModeSwitch, type AppMode } from "./components/ModeSwitch";
import { Segmented } from "./components/AdvancedPanel";
import { LangSwitch } from "./components/LangSwitch";
import { MetaPanel } from "./components/MetaPanel";
import { UpdateStrip } from "./components/UpdateStrip";
import { maxBannerSize } from "../core/bannerPlace";
import { MAX_BANNER_SIZE } from "../core/limits";
import { footageSec } from "../core/timeline";
import { m } from "../i18n";
import type { CardPatch } from "./preview/CardHandles";
import { PreviewPlayer } from "./preview/PreviewPlayer";
import { outputAspect } from "./preview/previewLook";
import { planBatch, previewSourceOf } from "./batchPlan";
import { chooseLang, useLang } from "./lang";
import { useBatch } from "./useBatch";
import { useFileList } from "./useFileList";
import { useUpdate } from "./useUpdate";
import { appendNew, basename } from "./util";
import { useCaptions } from "./text/useCaptions";
import { renderTextPng, TextPictureError } from "./text/renderTextPng";
import { textRequests } from "./text/textRequests";

/** What the right column shows in the main mode: the result as it will look,
 *  or the batch. Run switches to the batch by itself, new files to the result. */
const SIDES = ["preview", "queue"] as const;
type Side = (typeof SIDES)[number];

const inspectFiles = (paths: string[]) => api.inspectFiles(paths);

/** One card per copy, in the order the host numbers them: all copies of the
 *  first file, then of the second. A single copy keeps the file's own name. */
function cardNames(paths: string[], copies: number): string[] {
  return paths.flatMap((path) =>
    Array.from({ length: copies }, (_, n) => (copies > 1 ? `${basename(path)} · ${n + 1}` : basename(path)))
  );
}

export function App() {
  // First of the hooks: the host must hear the language before anything below
  // asks it for a sentence.
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
    api.setLang(lang).catch(() => {});
  }, [lang]);
  const [mode, setMode] = useState<AppMode>("uniq");
  const [state, setState] = useState<SettingsState>(initialSettings);
  // Each mode keeps its own list, so a look at the other mode does not cost the
  // user theirs.
  const uniqFiles = useFileList(inspectFiles, lang);
  const [metaFiles, setMetaFiles] = useState<string[]>([]);
  const batch = useBatch();
  const update = useUpdate();
  // Only so that an update asks before its restart empties the lists.
  const listOpen = uniqFiles.paths.length > 0 || metaFiles.length > 0;
  useEffect(() => {
    api.setListOpen(listOpen).catch(() => {});
  }, [listOpen]);
  const [side, setSide] = useState<Side>("preview");
  const bannerPicks = useRef({ asked: 0, taken: 0 });
  const starting = useRef(false);
  const sideLabelId = useId();
  // The verdicts hold sentences, so the plan is made again when the language changes.
  const plan = useMemo(
    () => planBatch(uniqFiles.paths, uniqFiles.entries, state),
    [uniqFiles.paths, uniqFiles.entries, state, lang]
  );
  const previewOptions = useMemo(() => settingsToOptions(state), [state]);
  const previewSource = useMemo(
    () => previewSourceOf(uniqFiles.paths, uniqFiles.entries),
    [uniqFiles.paths, uniqFiles.entries]
  );
  // The shape the preview has. Captions are laid out for it, in the window and
  // for the files alike, and the banner's largest size depends on nothing else.
  const aspect = outputAspect(previewOptions, previewSource?.info ?? null);
  const captions = useCaptions(state, setState, aspect);
  const b = state.banner;
  const bannerMaxSize = b ? maxBannerSize({ w: aspect, h: 1 }, { w: b.width, h: b.height }, b.box) : MAX_BANNER_SIZE;
  const previewSec = previewSource?.info.kind === "video" ? footageSec(previewSource.info) : null;
  // The first video's frame for the distortion preview; null while it loads
  // and when there is no video.
  const [poster, setPoster] = useState<string | null>(null);
  const previewPath = plan.preview?.path ?? null;
  useEffect(() => {
    setPoster(null);
    if (!previewPath) return;
    let stale = false;
    api.posterFrame(previewPath).then(
      (p) => { if (!stale) setPoster(p); },
      () => {}
    );
    return () => { stale = true; };
  }, [previewPath]);

  useEffect(() => {
    // A file dropped anywhere but a drop zone would navigate the window to
    // it — the whole app, Stop included, gone mid-batch. The zones handle
    // their own drops; everywhere else a drop does nothing.
    const swallow = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, []);

  /** The identity and the CapCut mark are the uniquifier's own fields, so a
   *  choice made in either mode is the one the other mode starts with. */
  const metaOptions: MetaOptions = {
    identity: state.advanced.identity,
    capcutMark: state.advanced.capcutMark,
  };
  const setMetaOptions = (m: MetaOptions) =>
    setState((s) => ({ ...s, advanced: { ...s.advanced, identity: m.identity, capcutMark: m.capcutMark } }));

  /** `count` copies of every file the host can read. A file the banner does
   *  not fit is sent too: the host reports it on its cards. */
  async function run() {
    // Drawing the captions takes a moment: a second press must not start twice.
    // Only until the batch is sent: the host answers when it has ended, and
    // after Stop the next one must not wait for that.
    if (plan.send.length === 0 || starting.current) return;
    starting.current = true;
    let request;
    try {
      request = await prepareBatch();
    } finally {
      starting.current = false;
    }
    if (request) await api.start(request);
  }

  async function prepareBatch(): Promise<UniqueStartRequest | undefined> {
    const outDir = await api.chooseOutDir();
    if (!outDir) return;
    const inputs = plan.send.slice();
    // The captions are drawn for the previewed video's shape, and a caption that
    // cannot be drawn stops the run: it is never left out in silence.
    let texts;
    try {
      texts = await textRequests(state.texts, plan.videos > 0, (t) => renderTextPng(t, aspect));
    } catch (e) {
      captions.setRunNote(e instanceof TextPictureError ? e.message : m().text.notDrawn);
      return;
    }
    captions.setRunNote(null);
    const batchId = batch.begin("uniq", cardNames(inputs, state.count));
    setSide("queue");
    return { batchId, inputs, opts: batchOptions(state, plan), copies: state.count, outDir, ...(texts.length > 0 ? { texts } : {}) };
  }

  /** A metadata batch: every file once, the picture untouched. */
  async function runMeta() {
    if (metaFiles.length === 0) return;
    const outDir = await api.chooseOutDir();
    if (!outDir) return;
    const inputs = metaFiles.slice();
    const batchId = batch.begin("meta", cardNames(inputs, 1));
    await api.startMeta({ batchId, inputs, opts: metaOptions, outDir });
  }

  /** The host's image dialog for the photo first frame. A null answer is a
   *  cancel, or a file main has already refused through `onError`; either way
   *  the state keeps whatever cover it had. */
  async function pickCover() {
    const cover = await api.pickCover();
    if (!cover) return;
    setState((s) => ({ ...s, advanced: { ...s.advanced, cover } }));
  }

  /** A move or a resize made on the preview goes into the banner's settings. */
  function changeBanner(patch: CardPatch) {
    setState((s) => (s.banner ? { ...s, banner: { ...s.banner, ...patch } } : s));
  }

  /** The same for the banner; the one chosen before keeps its settings. */
  async function pickBanner() {
    // Reading a long file takes a second or two: its answer must not replace a
    // banner chosen after it.
    const picks = bannerPicks.current;
    const mine = ++picks.asked;
    const pick = await api.pickBanner();
    if (!pick || mine < picks.taken) return;
    picks.taken = mine;
    setState((s) => withBanner(s, pick));
    captions.select({ kind: "banner" });
  }

  const addUniqFiles = (paths: string[]) => {
    if (paths.length === 0) return;
    uniqFiles.add(paths);
    setSide("preview");
  };
  const addMetaFiles = (paths: string[]) => setMetaFiles((fs) => appendNew(fs, paths));

  // The mode switch is locked while a batch runs, so this differs only once
  // it has ended and the user has looked at the other mode.
  const queueShown = mode === batch.queueMode;
  const shownCopies = queueShown ? batch.copies : [];
  const previewShown = mode === "uniq" && side === "preview";

  return (
    <div className="app">
      <UpdateStrip state={update} onInstall={api.updateInstall} onLater={api.updateLater} onSite={api.openSite} />
      <header className="app-header reveal reveal-1">
        <span className="logo-mark" aria-hidden>
          <svg viewBox="0 0 32 32" fill="none">
            <defs>
              <linearGradient id="lm-grad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
                <stop stopColor="var(--accent-2)" />
                <stop offset="1" stopColor="var(--accent-deep)" />
              </linearGradient>
            </defs>
            <rect className="lm-frame lm-frame-back" x="5.5" y="5.5" width="21" height="21" rx="6" />
            <rect className="lm-frame lm-frame-mid" x="5.5" y="5.5" width="21" height="21" rx="6" />
            <rect x="5.5" y="5.5" width="21" height="21" rx="6" stroke="url(#lm-grad)" strokeWidth="1.6" />
            <circle cx="16" cy="16" r="5" stroke="url(#lm-grad)" strokeWidth="1.6" />
            <circle className="lm-pupil" cx="16" cy="16" r="1.8" fill="var(--accent-2)" />
          </svg>
        </span>
        <span className="wordmark-lockup">
          <span className="wordmark">unique<b>media</b></span>
          <span className="tagline">media uniquifier</span>
        </span>
        <span className="header-spacer" />
        <LangSwitch value={lang} onChange={chooseLang} />
        <span className="version">v{__APP_VERSION__}</span>
      </header>
      <div className="app-body">
        <aside className="col-settings reveal reveal-2">
          <ModeSwitch value={mode} onChange={setMode} disabled={batch.running} />
          {mode === "uniq" ? (
            <SettingsPanel
              files={uniqFiles.paths}
              plan={plan}
              state={state}
              running={batch.running}
              onPickFiles={async () => addUniqFiles(await api.pickFiles())}
              onAddFiles={addUniqFiles}
              onRemoveFile={uniqFiles.remove}
              onClearFiles={uniqFiles.clear}
              onChange={setState}
              onRun={run}
              onStop={batch.stop}
              onPickCover={pickCover}
              onPickBanner={pickBanner}
              bannerMaxSize={bannerMaxSize}
              selectedText={captions.openId}
              textMaxSize={captions.openMaxSize}
              onSelectText={(id) => captions.select(id === null ? null : { kind: "text", id })}
              onSelectBanner={() => captions.select({ kind: "banner" })}
              videoSec={previewSec}
              runNote={captions.runNote}
              poster={poster}
            />
          ) : (
            <MetaPanel
              files={metaFiles}
              value={metaOptions}
              running={batch.running}
              onPick={async () => addMetaFiles(await api.pickFiles())}
              onAdd={addMetaFiles}
              onRemove={(path) => setMetaFiles((fs) => fs.filter((p) => p !== path))}
              onClear={() => setMetaFiles([])}
              onChange={setMetaOptions}
              onRun={runMeta}
              onStop={batch.stop}
            />
          )}
        </aside>
        <main className="col-queue reveal reveal-3">
          <div className="queue-head">
            {mode === "uniq" ? (
              <>
                <span id={sideLabelId} className="sr-only">{m().side.label}</span>
                <Segmented
                  labelId={sideLabelId}
                  modes={SIDES}
                  labels={{
                    preview: m().side.preview,
                    queue: shownCopies.length > 0 ? m().side.queueCount(shownCopies.length) : m().side.queue,
                  }}
                  value={side}
                  onChange={setSide}
                />
              </>
            ) : (
              <h2 className="queue-heading">
                {m().queue.heading}
                {shownCopies.length > 0 && <span className="queue-count">{shownCopies.length}</span>}
              </h2>
            )}
            <BatchProgress
              // BatchProgress reads the tally as Math.min(index + 1, count).
              index={batch.settled - 1}
              count={queueShown ? batch.count : 0}
              fraction={batch.count > 0 ? batch.settled / batch.count : 0}
              postPass={queueShown ? batch.postPass : null}
            />
          </div>
          {/* Hidden rather than unmounted: its clips were made by ffmpeg, and a
              look at the queue should not have them made again. */}
          <div className="side-preview" hidden={!previewShown}>
            <PreviewPlayer
              source={previewSource}
              options={previewOptions}
              banner={state.banner}
              cover={state.advanced.cover}
              active={previewShown}
              videoCount={plan.videos}
              texts={state.texts}
              layouts={captions.layouts}
              selection={captions.selection}
              onSelect={captions.select}
              onBannerChange={batch.running ? undefined : changeBanner}
              onTextChange={batch.running ? undefined : captions.change}
              onTextRemove={batch.running ? undefined : captions.remove}
            />
          </div>
          {!previewShown && queueShown && batch.notice && (
            <p className="batch-notice" role="status">{batch.notice}</p>
          )}
          {!previewShown && (
            <CopyQueue
              copies={shownCopies}
              onOpen={batch.open}
              onReveal={batch.reveal}
              emptyHint={mode === "meta" ? m().queue.emptyMeta : undefined}
            />
          )}
        </main>
      </div>
    </div>
  );
}
