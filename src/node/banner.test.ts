import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import { inspectBanner, resolveBanner } from "./banner";
import { bannerKeyFilter } from "../core/bannerKey";
import type { BannerOptions, MediaInfo } from "../core/types";

function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { encoding: "buffer" });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr.toString());
}

/** A flat backdrop with a gold box well inside it, 10 frames. */
const onBackdrop = (colour: string) =>
  `color=c=${colour}:s=320x240:d=1:r=10,drawbox=x=100:y=80:w=120:h=80:color=gold:t=fill,format=yuv420p`;

/** The same HEVC file with its first PPS in the decoder configuration moved to
 *  layer 1: what Apple's alpha files look like to the reader, with nothing else
 *  changed (a real one is 1.7 MB of someone else's video). */
function withLayerOnePps(bytes: Buffer): Buffer {
  const out = Buffer.from(bytes);
  let at = out.indexOf("hvcC") + 4 + 23;
  for (let arrays = out[at - 1]; arrays > 0; arrays--) {
    const type = out[at] & 0x3f;
    const count = out.readUInt16BE(at + 1);
    at += 3;
    for (let i = 0; i < count; i++) {
      const length = out.readUInt16BE(at);
      if (type === 34) { out[at + 3] = (out[at + 3] & 7) | (1 << 3); return out; }
      at += 2 + length;
    }
  }
  throw new Error("no PPS in the test file");
}

let dir = "";
const f = (name: string) => join(dir, name);
const probe = (path: string) => new FfmpegExecutor().probe(path);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "banner-"));
  ffmpeg(["-f", "lavfi", "-i", onBackdrop("0x00b140"), "-c:v", "libx264", f("green.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", onBackdrop("0x0047bb"), "-c:v", "libx264", f("blue.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1:r=10,format=yuv420p", "-c:v", "libx264", f("opaque.mp4")]);
  // Corners that are green but different from each other are not a backdrop.
  ffmpeg(["-f", "lavfi", "-i", "gradients=s=320x240:d=1:r=10:c0=0x00b140:c1=0xb14000:x0=0:y0=0:x1=320:y1=0,format=yuv420p", "-c:v", "libx264", f("greenish-gradient.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.5:s=320x240:d=1:r=10,format=yuva420p", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", f("alpha.webm")]);
  ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.5:s=320x240:d=1:r=10,format=yuva420p", "-c:v", "libvpx", "-auto-alt-ref", "0", "-pix_fmt", "yuva420p", f("alpha8.webm")]);
  ffmpeg(["-f", "lavfi", "-i", "color=c=red@0.5:s=320x240:d=1:r=10,format=yuva444p10le", "-c:v", "prores_ks", "-profile:v", "4444", "-pix_fmt", "yuva444p12le", f("alpha.mov")]);
  // Without the alpha_mode tag a VP9 is just a picture.
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1:r=10,format=yuv420p", "-c:v", "libvpx-vp9", f("plain.webm")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1:r=10,format=yuv420p", "-c:v", "libx265", "-tag:v", "hvc1", "-x265-params", "log-level=none", f("opaque-hevc.mov")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1", "-frames:v", "1", f("still.png")]);
  writeFileSync(f("layered-hevc.mov"), withLayerOnePps(readFileSync(f("opaque-hevc.mov"))));
  writeFileSync(f("broken.mp4"), Buffer.alloc(200, 7));
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

/** Alpha at the corner and at the middle of the first frame after the key the graph applies. */
function keyedAlpha(path: string, colour: string): { corner: number; middle: number } {
  const r = spawnSync(
    FFMPEG,
    ["-v", "error", "-i", path, "-frames:v", "1", "-vf", `${bannerKeyFilter({ mode: "chroma", color: colour })},format=rgba`, "-f", "rawvideo", "-"],
    { maxBuffer: 1 << 24 }
  );
  if (r.status !== 0) throw new Error(r.stderr.toString());
  const px = (x: number, y: number) => r.stdout[(y * 320 + x) * 4 + 3];
  return { corner: px(2, 2), middle: px(160, 120) };
}

describe("inspectBanner key", () => {
  test("a flat green backdrop is keyed as chroma with the measured colour", async () => {
    const { key } = await inspectBanner(f("green.mp4"), probe);
    expect(key.mode).toBe("chroma");
    if (key.mode === "chroma") {
      expect(key.color).toMatch(/^0x[0-9a-f]{6}$/);
      // The measured colour is the one that removes the backdrop and keeps the box.
      expect(keyedAlpha(f("green.mp4"), key.color)).toEqual({ corner: 0, middle: 255 });
    }
  });

  test("a flat blue backdrop is keyed as chroma too", async () => {
    const { key } = await inspectBanner(f("blue.mp4"), probe);
    expect(key.mode).toBe("chroma");
    if (key.mode === "chroma") expect(keyedAlpha(f("blue.mp4"), key.color)).toEqual({ corner: 0, middle: 255 });
  });

  test("an ordinary picture is opaque", async () => {
    expect((await inspectBanner(f("opaque.mp4"), probe)).key).toEqual({ mode: "opaque" });
  });

  test("green corners that differ from each other are opaque", async () => {
    expect((await inspectBanner(f("greenish-gradient.mp4"), probe)).key).toEqual({ mode: "opaque" });
  });

  test("VP9 marked alpha_mode=1 is alpha read by the libvpx-vp9 decoder", async () => {
    expect((await inspectBanner(f("alpha.webm"), probe)).key).toEqual({ mode: "alpha", decoder: "libvpx-vp9" });
  });

  test("VP8 marked alpha_mode=1 is alpha read by the libvpx decoder", async () => {
    expect((await inspectBanner(f("alpha8.webm"), probe)).key).toEqual({ mode: "alpha", decoder: "libvpx" });
  });

  test("a VP9 without the alpha mark is not alpha", async () => {
    expect((await inspectBanner(f("plain.webm"), probe)).key.mode).not.toBe("alpha");
  });

  test("a pixel format with alpha (ProRes 4444) is alpha with the default decoder", async () => {
    expect((await inspectBanner(f("alpha.mov"), probe)).key).toEqual({ mode: "alpha", decoder: null });
  });

  test("an ordinary opaque HEVC is not refused", async () => {
    expect((await inspectBanner(f("opaque-hevc.mov"), probe)).key.mode).not.toBe("alpha");
  });

  test("refuses HEVC with an alpha layer and points to the green or .webm version", async () => {
    await expect(inspectBanner(f("layered-hevc.mov"), probe)).rejects.toThrow(/HEVC.*(green|webm)/s);
  });

  test("does not call a layer transparency when the file does not say it is", async () => {
    await expect(inspectBanner(f("layered-hevc.mov"), probe)).rejects.toThrow(/several layers/);
    await expect(inspectBanner(f("layered-hevc.mov"), probe)).rejects.not.toThrow(/stores its transparency/);
  });

  test("says transparency for a real Apple HEVC-with-alpha file", async () => {
    await expect(inspectBanner(join(import.meta.dir, "fixtures", "hevc-alpha.mov"), probe)).rejects.toThrow(/stores its transparency in HEVC/);
  });

  test("returns the probed info next to the key", async () => {
    const { info } = await inspectBanner(f("green.mp4"), probe);
    expect(info).toMatchObject({ width: 320, height: 240 });
    expect(info.durationSec).toBeGreaterThan(0.5);
  });
});

describe("inspectBanner refusals", () => {
  test("refuses a still image and says to pick a video", async () => {
    await expect(inspectBanner(f("still.png"), probe)).rejects.toThrow(/picture/);
  });

  test("refuses a file that cannot be read", async () => {
    await expect(inspectBanner(f("broken.mp4"), probe)).rejects.toThrow(/Could not open/);
  });

  test("refuses a file that is not there", async () => {
    await expect(inspectBanner(f("absent.mp4"), probe)).rejects.toThrow(/Could not open/);
  });

  test.each([0, Number.NaN, -1])("refuses a duration of %p", async (durationSec) => {
    const fake = async (): Promise<MediaInfo> => ({ kind: "video", durationSec, width: 320, height: 240, hasAudio: false });
    await expect(inspectBanner(f("green.mp4"), fake)).rejects.toThrow(/how long/);
  });
});

describe("resolveBanner", () => {
  const options = (patch: Partial<BannerOptions> = {}): BannerOptions => ({
    path: f("green.mp4"), atSec: 2, volume: 1, pauseVideo: false, ...patch,
  });

  test("returns the options with the info and the key", async () => {
    const resolved = await resolveBanner(options({ atSec: 1.5, volume: 0.4, pauseVideo: true }), probe);
    expect(resolved).toMatchObject({ path: f("green.mp4"), atSec: 1.5, volume: 0.4, pauseVideo: true });
    expect(resolved.key.mode).toBe("chroma");
    expect(resolved.info.width).toBe(320);
  });

  test("accepts the ends of the ranges: atSec 0 and volume 0 and 1", async () => {
    await resolveBanner(options({ atSec: 0, volume: 0 }), probe);
    await resolveBanner(options({ volume: 1 }), probe);
  });

  test.each([-0.01, Number.NaN, Number.POSITIVE_INFINITY])("refuses atSec %p", async (atSec) => {
    await expect(resolveBanner(options({ atSec }), probe)).rejects.toThrow(/start time/);
  });

  test.each([-0.01, 1.01, Number.NaN])("refuses volume %p", async (volume) => {
    await expect(resolveBanner(options({ volume }), probe)).rejects.toThrow(/volume/);
  });

  test("accepts the ends of the size range and a place on the frame's edge", async () => {
    await resolveBanner(options({ size: 0.2, at: { x: 0, y: 1 } }), probe);
    await resolveBanner(options({ size: 3, at: { x: 1, y: 0 } }), probe);
  });

  test.each([0.19, 3.01, Number.NaN])("refuses size %p", async (size) => {
    await expect(resolveBanner(options({ size }), probe)).rejects.toThrow(/size/);
  });

  test.each([{ x: -0.01, y: 0.5 }, { x: 0.5, y: 1.01 }, { x: Number.NaN, y: 0.5 }])("refuses place %p", async (at) => {
    await expect(resolveBanner(options({ at }), probe)).rejects.toThrow(/position/);
  });

  test("finds the card only for a banner that is moved or resized", async () => {
    expect((await resolveBanner(options(), probe)).box).toBeUndefined();
    expect((await resolveBanner(options({ size: 1, at: null }), probe)).box).toBeUndefined();
    const moved = await resolveBanner(options({ size: 0.5 }), probe);
    expect(moved.size).toBe(0.5);
    // The gold box of the fixture is 120x80 of 320x240.
    expect(moved.box?.w).toBeCloseTo(120 / 320, 1);
  });

  test("checks the numbers before it opens the file", async () => {
    let probed = false;
    await expect(
      resolveBanner(options({ atSec: -1 }), async (p) => { probed = true; return probe(p); })
    ).rejects.toThrow();
    expect(probed).toBe(false);
  });
});
