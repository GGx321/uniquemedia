import type { UpdateState } from "../../../electron/ipc";
import { m } from "../../i18n";

type Shown = Exclude<UpdateState, { kind: "none" }>;

function textOf(state: Shown): string {
  const t = m().update;
  switch (state.kind) {
    case "available":
    case "onSite": return t.available(state.version);
    case "waiting": return t.waiting;
    case "downloading": return t.downloading(state.percent);
    case "ready": return t.ready(state.version);
    case "installing": return t.installing;
    case "manual": return t.manual;
    case "failed": return t.problems[state.problem];
  }
}

/** What the press on the main button is called now; null when there is nothing to press. */
function actionOf(state: Shown): string | null {
  const t = m().update;
  if (state.kind === "available") return t.install;
  if (state.kind === "ready") return t.restart;
  if (state.kind === "manual") return t.openAgain;
  // Another try gives the same answer while the system is the same.
  if (state.kind === "failed" && state.problem !== "system") return t.retry;
  return null;
}

/**
 * The strip at the top of the window about a newer version of the app. Every
 * stage of the update is said here and nowhere else; the app stays usable under it.
 */
export function UpdateStrip({ state, onInstall, onLater, onSite }: {
  state: UpdateState;
  onInstall: () => void;
  onLater: () => void;
  onSite: () => void;
}) {
  if (state.kind === "none") return null;
  const t = m().update;
  const action = actionOf(state);
  // The site is the only way for one, and a second way after a failure.
  const toSite = state.kind === "onSite" || (state.kind === "failed" && action !== null);
  return (
    <section className={state.kind === "failed" ? "update-strip is-failed" : "update-strip"} aria-label={t.label}>
      {/* Read out when it changes, but not at every percent. */}
      <span className="update-text" role={state.kind === "downloading" ? undefined : "status"}>{textOf(state)}</span>
      {action !== null && (
        <button type="button" className="ghost-btn update-main" onClick={onInstall}>{action}</button>
      )}
      {toSite && (
        <button type="button" className={action === null ? "ghost-btn update-main" : "ghost-btn"} onClick={onSite}>{t.site}</button>
      )}
      {state.kind !== "installing" && (
        <button type="button" className="ghost-btn" onClick={onLater}>{t.later}</button>
      )}
    </section>
  );
}
