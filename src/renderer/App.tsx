import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { MetaOptions } from "../../electron/ipc";
import type { UiCopy } from "./types";
import type { Source } from "./components/DropZone";
import {
  SettingsPanel,
  settingsToOptions,
  settingsToPhotoOptions,
  type SettingsState,
} from "./components/SettingsPanel";
import { CopyQueue } from "./components/CopyQueue";
import { BatchProgress, type PostPassPhase } from "./components/BatchProgress";
import { ModeSwitch, type AppMode } from "./components/ModeSwitch";
import { MetaPanel } from "./components/MetaPanel";
import { appendNew, basename } from "./util";

const initial: SettingsState = {
  count: 10,
  format: "original",
  advanced: {
    keepTrendAudio: false,
    allowMirror: false,
    targetDistance: 38,
    strength: 1.0,
    // iPhone by default, as the switch this replaced defaulted to on.
    identity: "iphone",
    // Defaults to deciding from the picture: padding is invisible on a flat
    // background and a visible border on a photograph, and the user should not
    // have to know which one they dropped in.
    edgeMode: "auto",
    firstFrame: "off",
    cover: null,
    frame: false,
    // The CapCut export mark is off by default; it is offered only for a video
    // in iPhone mode (see AdvancedPanel).
    capcutMark: false,
    distortion: false,
    distortionAxis: "h",
    distortionStrength: 0.5,
  },
};

/** The empty queue's hint in the metadata mode; the uniquifier keeps the
 *  queue's own. */
const META_EMPTY_HINT = "Очередь пуста — добавьте файлы и нажмите «Сменить метаданные».";

export function App() {
  const [mode, setMode] = useState<AppMode>("uniq");
  // The metadata mode's inputs. Kept while the uniquifier is on screen, so a
  // look at the other mode does not cost the user the list.
  const [files, setFiles] = useState<string[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [sourcePath, setSourcePath] = useState<string | null>(null);
  const [state, setState] = useState<SettingsState>(initial);
  const [copies, setCopies] = useState<UiCopy[]>([]);
  const [running, setRunning] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  // Overall progress is "completed / total" (parallel-friendly): with copies
  // running concurrently there is no single "current" copy. `count` is the batch
  // total (0 hides BatchProgress); the completed tally derives from done cards.
  const [count, setCount] = useState(0);
  // The inter-copy check that follows the last copy. Every card is green by
  // then, so this is the only sign the batch is still doing something.
  const [postPass, setPostPass] = useState<PostPassPhase | null>(null);
  // The source video's frame for the distortion preview; null for a still or
  // while it loads.
  const [poster, setPoster] = useState<string | null>(null);
  const posterRequest = useRef(0);
  const pathByIndex = useRef(new Map<number, string>());
  // Which mode the queue's cards belong to. Each mode shows only its own
  // batch's cards, so the uniquifier never shows a metadata batch's «Готово»
  // and the other way round; switching back shows them again.
  const [queueMode, setQueueMode] = useState<AppMode>("uniq");
  // Whether a batch is running as far as the screen is concerned. After Stop
  // the files already in ffmpeg still tick their progress; those ticks must
  // not bring back cards Stop removed.
  const live = useRef(false);
  // The running metadata batch's inputs, so a card created by an event is
  // named after its file rather than «Копия N»; null for a uniquifier batch.
  const metaInputs = useRef<string[] | null>(null);

  useEffect(() => {
    /** The name of a card an event creates: its source file in a metadata
     *  batch, its copy number in the uniquifier's. */
    const fallbackName = (index: number): string => {
      const inputs = metaInputs.current;
      if (!inputs) return `Копия ${index + 1}`;
      const input = inputs[index];
      return input ? basename(input) : `Файл ${index + 1}`;
    };
    // Per-copy render fraction only updates THAT copy's card; it no longer
    // feeds the overall progress. A card that already knows its file (one the
    // post-pass is regenerating) keeps that name rather than the placeholder.
    api.onBatchProgress((p) => {
      if (!live.current) return;
      setCopies((cs) =>
        upsert(cs, {
          index: p.index,
          name: cs.find((c) => c.index === p.index)?.name ?? fallbackName(p.index),
          status: "rendering",
          fraction: p.fraction,
        })
      );
    });
    // Fires again for a copy the post-pass regenerated: the card went back to
    // "rendering" on that render's progress ticks and returns to "done" here,
    // with the new picture and verification.
    api.onCopyDone((c) => {
      pathByIndex.current.set(c.index, c.path);
      setCopies((cs) => upsert(cs, {
        index: c.index, name: basename(c.path), status: "done",
        thumb: c.thumb, verify: c.verify,
      }));
    });
    // A file of a metadata batch that failed; the rest of the batch goes on,
    // and its card says why.
    api.onCopyError((e) => {
      setCopies((cs) => upsert(cs, {
        index: e.index,
        name: cs.find((c) => c.index === e.index)?.name ?? fallbackName(e.index),
        status: "error",
        error: e.message,
      }));
    });
    api.onPostPass((p) => setPostPass(p));
    api.onBatchDone(() => { live.current = false; setRunning(false); setCount(0); setPostPass(null); });
    // The batch as a whole failed, so a file still waiting its turn never
    // gets one: its card would read «В очереди» forever. Only a metadata
    // batch queues cards ahead of their progress.
    api.onError((e) => {
      live.current = false;
      setRunning(false);
      setCount(0);
      setPostPass(null);
      setCopies((cs) => cs.filter((c) => c.status !== "pending"));
      alert(e.message);
    });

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

  async function loadSource(path: string) {
    setAnalyzing(true);
    try {
      const info = await api.probe(path);
      // Null means main could not identify the file and has already said why
      // through onError — as its own sentence, rather than wrapped in the IPC
      // plumbing an error thrown across the bridge would arrive in.
      if (!info) return;
      setSourcePath(path);
      setSource({ name: basename(path), info });
      // new source -> reset the queue and progress — if the queue is the
      // uniquifier's: a metadata batch's results are not this source's to clear.
      if (queueMode === "uniq") {
        setCopies([]);
        setCount(0);
        pathByIndex.current.clear();
      }
      posterRequest.current++;
      setPoster(null);
      if (info.kind === "video") {
        // A slower answer for a source that has since been replaced is dropped.
        const current = ++posterRequest.current;
        api.posterFrame(path)
          .then((p) => { if (posterRequest.current === current) setPoster(p); })
          .catch(() => { if (posterRequest.current === current) setPoster(null); });
      }
    } catch (err) {
      // Identifying the file is now where an unreadable format is named — a
      // HEIC, say, which the bundled ffmpeg cannot open and which reports what
      // to do about it. Swallowing that would leave the user with a dropzone
      // that simply does nothing.
      alert(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  }

  async function run() {
    if (!sourcePath) return;
    const outDir = await api.chooseOutDir();
    if (!outDir) return;
    setCopies([]);
    pathByIndex.current.clear();
    metaInputs.current = null;
    live.current = true;
    setQueueMode("uniq");
    setRunning(true);
    setCount(state.count);
    setPostPass(null);
    // A still gets the options a still can use; main re-detects the kind from
    // the file itself, so a wrong guess here costs nothing.
    const opts =
      source?.info.kind === "photo" ? settingsToPhotoOptions(state) : settingsToOptions(state);
    await api.start({ input: sourcePath, opts, count: state.count, outDir });
  }

  /** The identity and the CapCut mark are the uniquifier's own fields, so a
   *  choice made in either mode is the one the other mode starts with. */
  const metaOptions: MetaOptions = {
    identity: state.advanced.identity,
    capcutMark: state.advanced.capcutMark,
  };
  const setMetaOptions = (m: MetaOptions) =>
    setState((s) => ({ ...s, advanced: { ...s.advanced, identity: m.identity, capcutMark: m.capcutMark } }));

  const addFiles = (paths: string[]) => setFiles((fs) => appendNew(fs, paths));

  /**
   * A metadata batch. Every file gets its card at once, under its own name,
   * so the whole batch is on screen from the start; the events then move
   * each card along by its position in `inputs`.
   */
  async function runMeta() {
    if (files.length === 0) return;
    const outDir = await api.chooseOutDir();
    if (!outDir) return;
    const inputs = files.slice();
    pathByIndex.current.clear();
    metaInputs.current = inputs;
    live.current = true;
    setQueueMode("meta");
    setCopies(inputs.map((path, index): UiCopy => ({ index, name: basename(path), status: "pending" })));
    setRunning(true);
    setCount(inputs.length);
    setPostPass(null);
    await api.startMeta({ inputs, opts: metaOptions, outDir });
  }

  /** The host's image dialog for the photo first frame. A null answer is a
   *  cancel, or a file main has already refused through `onError`; either way
   *  the state keeps whatever cover it had. */
  async function pickCover() {
    const cover = await api.pickCover();
    if (!cover) return;
    setState((s) => ({ ...s, advanced: { ...s.advanced, cover } }));
  }

  function stop() {
    api.cancel();
    live.current = false;
    setRunning(false);
    setCount(0);
    setPostPass(null);
    // What was written stays, and so does what failed and why.
    setCopies((cs) => cs.filter((c) => c.status === "done" || c.status === "error"));
  }

  // Overall progress = settled / total, where a failed file is settled too:
  // it will not be tried again. BatchProgress reads the counter as
  // Math.min(index + 1, count), so index = settledCount - 1 makes it show
  // `settledCount/count`.
  const settledCount = copies.filter((c) => c.status === "done" || c.status === "error").length;

  // The mode switch is locked while a batch runs, so this differs only once
  // it has ended and the user has looked at the other mode.
  const queueShown = mode === queueMode;
  const shownCopies = queueShown ? copies : [];

  // By the whole file name: a metadata batch keeps the sources' names, and
  // `1.mp4` is the tail of `11.mp4`.
  const open = (name: string) => {
    const entry = [...pathByIndex.current.values()].find((p) => basename(p) === name);
    if (entry) api.openFile(entry);
  };
  const reveal = (name: string) => {
    const entry = [...pathByIndex.current.values()].find((p) => basename(p) === name);
    if (entry) api.revealInFolder(entry);
  };

  return (
    <div className="app">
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
        <span className="version">v{__APP_VERSION__}</span>
      </header>
      <div className="app-body">
        <aside className="col-settings reveal reveal-2">
          <ModeSwitch value={mode} onChange={setMode} disabled={running} />
          {mode === "uniq" ? (
            <SettingsPanel
              source={source}
              state={state}
              running={running}
              analyzing={analyzing}
              onPick={async () => { const p = await api.pickFile(); if (p) loadSource(p); }}
              onDropFile={loadSource}
              onChange={setState}
              onRun={run}
              onStop={stop}
              onPickCover={pickCover}
              poster={poster}
            />
          ) : (
            <MetaPanel
              files={files}
              value={metaOptions}
              running={running}
              onPick={async () => addFiles(await api.pickFiles())}
              onAdd={addFiles}
              onRemove={(path) => setFiles((fs) => fs.filter((p) => p !== path))}
              onClear={() => setFiles([])}
              onChange={setMetaOptions}
              onRun={runMeta}
              onStop={stop}
            />
          )}
        </aside>
        <main className="col-queue reveal reveal-3">
          <div className="queue-head">
            <h2 className="queue-heading">
              Очередь
              {shownCopies.length > 0 && <span className="queue-count">{shownCopies.length}</span>}
            </h2>
            <BatchProgress
              index={settledCount - 1}
              count={queueShown ? count : 0}
              fraction={count > 0 ? settledCount / count : 0}
              postPass={running && queueShown ? postPass : null}
            />
          </div>
          <CopyQueue copies={shownCopies} onOpen={open} onReveal={reveal} emptyHint={mode === "meta" ? META_EMPTY_HINT : undefined} />
        </main>
      </div>
    </div>
  );
}

function upsert(list: UiCopy[], item: UiCopy): UiCopy[] {
  const i = list.findIndex((c) => c.index === item.index);
  if (i === -1) return [...list, item].sort((a, b) => a.index - b.index);
  const next = list.slice();
  next[i] = { ...next[i], ...item };
  return next;
}
