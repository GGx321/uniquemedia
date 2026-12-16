import { appendFileSync } from "node:fs";

/**
 * Waits for the installers of a release: the Windows one and the FIRST mac one.
 *
 * GitHub is short of Macs, and `runs-on` cannot say "this image or that one". So build.yml queues the same mac
 * build under several image names, and the release takes the one that got a machine first. `needs` would wait for
 * every one of them, also for those still in a queue, hence this poll of the run's own jobs.
 *
 *   bun scripts/pickInstallers.ts    in the pick job; writes `windows` and `mac`, artifact names, to GITHUB_OUTPUT
 */
export interface LaneJob {
  name: string;
  status: string;
  conclusion: string | null;
  /** Steps the job has begun; none when it never got a machine. */
  steps: number;
}

export type PickResult =
  | { state: "wait" }
  | { state: "ready"; windows: string; mac: string }
  | { state: "failed"; reason: string };

const WINDOWS = "build windows-latest";
const MAC = /^build (macos-\S+)$/;

/** GitHub drops a job it has no machine for: cancelled, with no step begun. A build that hangs past its time limit is
 *  cancelled too, but in the middle of its steps. */
const neverStarted = (j: LaneJob): boolean => j.conclusion === "cancelled" && j.steps === 0;

/**
 * A mac build that ran and failed stops the release, also next to one that passed: something is wrong with the commit
 * or the check. Only as far as it is known by then: nobody waits for the second mac once the first is done.
 */
export function pickInstallers(jobs: readonly LaneJob[]): PickResult {
  const windows = jobs.find((j) => j.name === WINDOWS);
  const macs = jobs.filter((j) => MAC.test(j.name));
  // Not listed yet, right after the run was created.
  if (windows === undefined || macs.length === 0) return { state: "wait" };
  const broken = [windows, ...macs].find(
    (j) => j.status === "completed" && j.conclusion !== "success" && (j === windows || !neverStarted(j))
  );
  if (broken) return { state: "failed", reason: `${broken.name} ended with ${broken.conclusion}` };
  const done = macs.find((j) => j.conclusion === "success");
  if (!done && macs.every((j) => j.status === "completed")) return { state: "failed", reason: "GitHub gave no Mac to any of the mac builds; rerun the failed jobs" };
  if (!done || windows.status !== "completed") return { state: "wait" };
  return { state: "ready", windows: "uniquemedia-windows-latest", mac: `uniquemedia-${MAC.exec(done.name)?.[1]}` };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** The run's jobs off the API's answer; anything of another shape is an error, not an empty list. */
export function parseJobs(body: unknown): LaneJob[] {
  if (!isRecord(body) || !Array.isArray(body.jobs)) throw new Error("the jobs answer has no list of jobs");
  return body.jobs.map((job: unknown) => {
    if (!isRecord(job) || typeof job.name !== "string" || typeof job.status !== "string") throw new Error("a job without a name or a status");
    return {
      name: job.name,
      status: job.status,
      conclusion: typeof job.conclusion === "string" ? job.conclusion : null,
      steps: Array.isArray(job.steps) ? job.steps.length : 0,
    };
  });
}

const POLL_MS = 20_000;
/** A quarter of an hour without an answer: longer than the usual hiccup of the API, which must not end a long wait. */
const MAX_MISSES = 45;

async function main(): Promise<void> {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_API_URL: api, GH_TOKEN: token, GITHUB_OUTPUT: output } = process.env;
  if (!repo || !run || !api || !token || !output) throw new Error("run this inside a GitHub Actions job with GH_TOKEN set");
  let misses = 0;
  for (;;) {
    let pick: PickResult = { state: "wait" };
    try {
      const r = await fetch(`${api}/repos/${repo}/actions/runs/${run}/jobs?per_page=100`, {
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (!r.ok) throw new Error(`the jobs of the run: HTTP ${r.status}`);
      pick = pickInstallers(parseJobs(await r.json()));
      misses = 0;
    } catch (err) {
      if (++misses >= MAX_MISSES) throw err;
      console.log(`no answer (${misses}): ${err instanceof Error ? err.message : String(err)}`);
    }
    if (pick.state === "failed") throw new Error(pick.reason);
    if (pick.state === "ready") {
      console.log(`taking ${pick.mac} and ${pick.windows}`);
      appendFileSync(output, `windows=${pick.windows}\nmac=${pick.mac}\n`);
      return;
    }
    await Bun.sleep(POLL_MS);
  }
}

if (import.meta.main) await main();
