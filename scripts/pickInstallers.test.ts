import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseJobs, pickInstallers, type LaneJob } from "./pickInstallers";

/** A job as the API lists it; "dropped" is one that never got a machine. */
const job = (name: string, end: string | null): LaneJob =>
  end === null ? { name, status: "queued", conclusion: null, steps: 0 }
  : end === "dropped" ? { name, status: "completed", conclusion: "cancelled", steps: 0 }
  : { name, status: "completed", conclusion: end, steps: 13 };
const run = (windows: string | null, ...macs: (string | null)[]): LaneJob[] => [
  job("release", null),
  job("build windows-latest", windows),
  ...macs.map((c, i) => job(`build ${["macos-latest", "macos-26", "macos-27"][i]}`, c)),
];

test("the first finished mac build is taken while the others still wait for a machine", () => {
  expect(pickInstallers(run("success", null, "success", null))).toEqual({
    state: "ready", windows: "uniquemedia-windows-latest", mac: "uniquemedia-macos-26",
  });
  expect(pickInstallers(run("success", "dropped", null, "success"))).toMatchObject({ mac: "uniquemedia-macos-27" });
});

test("it waits for Windows and for at least one mac", () => {
  expect(pickInstallers(run(null, "success"))).toEqual({ state: "wait" });
  expect(pickInstallers(run("success", null, "dropped"))).toEqual({ state: "wait" });
});

test("a build that ran and failed stops the release, even next to a good one", () => {
  expect(pickInstallers(run("success", "success", "failure"))).toMatchObject({ state: "failed" });
  expect(pickInstallers(run("failure", "success"))).toMatchObject({ state: "failed" });
  // Cut off at its time limit: it ran, unlike a dropped one.
  expect(pickInstallers(run("success", "success", "cancelled"))).toMatchObject({ state: "failed" });
  expect(pickInstallers(run("dropped", "success"))).toMatchObject({ state: "failed" });
});

test("no mac for anybody ends the wait; jobs that are not listed yet do not", () => {
  expect(pickInstallers(run("success", "dropped", "dropped", "dropped"))).toMatchObject({ state: "failed" });
  expect(pickInstallers([job("pick", null)])).toEqual({ state: "wait" });
  expect(() => parseJobs({ message: "Not Found" })).toThrow();
});

test("the builds in build.yml are found under the names and artifacts looked up here", () => {
  const text = readFileSync(`${import.meta.dir}/../.github/workflows/build.yml`, "utf8");
  const parsed = Bun.YAML.parse(text) as { jobs: { build: { name: string; strategy: { matrix: { include: { os: string }[] } } } } };
  const { name, strategy } = parsed.jobs.build;
  const jobs = strategy.matrix.include.map(({ os }) => job(name.replace("${{ matrix.os }}", os), "success"));
  expect(pickInstallers(jobs)).toEqual({ state: "ready", windows: "uniquemedia-windows-latest", mac: "uniquemedia-macos-latest" });
  expect(text).toContain("name: uniquemedia-${{ matrix.os }}");
});
