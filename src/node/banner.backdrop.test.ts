import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { inspectBanner } from "./banner";

function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { encoding: "buffer" });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr.toString());
}

/** A green backdrop with a gold box, 2 s at 10 fps, then `extra` applied to the whole picture. */
const green = (extra: string) =>
  `color=c=0x00b140:s=320x240:d=2:r=10,drawbox=x=100:y=80:w=120:h=80:color=gold:t=fill,${extra}format=yuv420p`;

let dir = "";
const f = (name: string) => join(dir, name);
const probe = (path: string) => new FfmpegExecutor().probe(path);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "banner-backdrop-"));
  ffmpeg(["-f", "lavfi", "-i", green("drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,0)',"), "-c:v", "libx264", f("black-first.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", green("fade=t=in:st=0:d=0.3,"), "-c:v", "libx264", f("fade-in.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", green("fade=t=in:st=0:d=1.2,"), "-c:v", "libx264", f("slow-fade.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "color=c=black:s=320x240:d=2:r=10,format=yuv420p", "-c:v", "libx264", f("all-black.mp4")]);
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe("a green-screen banner that opens dark is still taken for a backdrop", () => {
  test("one black first frame does not make it opaque", async () => {
    const { key } = await inspectBanner(f("black-first.mp4"), probe);
    expect(key.mode).toBe("chroma");
  });

  test("a 0.3 s fade-in from black does not make it opaque", async () => {
    const { key } = await inspectBanner(f("fade-in.mp4"), probe);
    expect(key.mode).toBe("chroma");
  });

  test("a fade-in that is still going shortly after the start is caught by the middle frame", async () => {
    const { key } = await inspectBanner(f("slow-fade.mp4"), probe);
    expect(key.mode).toBe("chroma");
  });

  test("the colour is the backdrop's, not a half-faded one", async () => {
    const { key } = await inspectBanner(f("fade-in.mp4"), probe);
    if (key.mode !== "chroma") throw new Error("expected chroma");
    const [r, g, b] = [2, 4, 6].map((at) => parseInt(key.color.slice(at, at + 2), 16));
    // 0x00b140 is (0, 177, 64); a colour taken mid-fade would have a smaller green.
    expect(g).toBeGreaterThan(165);
    expect(Math.max(r, b)).toBeLessThan(80);
  });

  test("a clip that is black throughout stays opaque", async () => {
    expect((await inspectBanner(f("all-black.mp4"), probe)).key).toEqual({ mode: "opaque" });
  });
});
