import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseJobs, pickInstallers, type LaneJob } from "./pickInstallers";

const job = (name: string, conclusion: string | null): LaneJob => ({ name, status: conclusion === null ? "queued" : "completed", conclusion });
const run = (windows: string | null, ...macs: (string | null)[]): LaneJob[] => [
  job("release", null),
  job("build windows-latest", windows),
  ...macs.map((c, i) => job(`build ${["macos-latest", "macos-26", "macos-15"][i]}`, c)),
];

test("the first finished mac build is taken while the others still wait for a machine", () => {
  expect(pickInstallers(run("success", null, "success", null))).toEqual({
    state: "ready", windows: "uniquemedia-windows-latest", mac: "uniquemedia-macos-26",
  });
  expect(pickInstallers(run("success", "cancelled", null, "success"))).toMatchObject({ mac: "uniquemedia-macos-15" });
});

test("it waits for Windows and for at least one mac", () => {
  expect(pickInstallers(run(null, "success"))).toEqual({ state: "wait" });
  expect(pickInstallers(run("success", null, "cancelled"))).toEqual({ state: "wait" });
});

test("a build that ran and failed stops the release, even next to a good one", () => {
  expect(pickInstallers(run("success", "success", "failure"))).toMatchObject({ state: "failed" });
  expect(pickInstallers(run("failure", "success"))).toMatchObject({ state: "failed" });
  expect(pickInstallers(run("cancelled", "success"))).toMatchObject({ state: "failed" });
});

test("no mac for anybody, or no build at all, ends the wait", () => {
  expect(pickInstallers(run("success", "cancelled", "cancelled", "cancelled"))).toMatchObject({ state: "failed" });
  expect(pickInstallers([job("release", null)])).toMatchObject({ state: "failed" });
  expect(() => parseJobs({ message: "Not Found" })).toThrow();
});

test("build.yml names its jobs and artifacts the way they are looked up here", () => {
  const parsed: unknown = Bun.YAML.parse(readFileSync(`${import.meta.dir}/../.github/workflows/build.yml`, "utf8"));
  expect(parsed).toMatchObject({
    jobs: { build: { name: "build ${{ matrix.os }}", strategy: { "fail-fast": false } }, release: { steps: expect.anything() } },
  });
  expect(readFileSync(`${import.meta.dir}/../.github/workflows/build.yml`, "utf8")).toContain("name: uniquemedia-${{ matrix.os }}");
});
