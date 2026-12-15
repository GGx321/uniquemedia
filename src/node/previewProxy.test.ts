import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FFMPEG, FFPROBE } from "./ffmpegRun";
import { FfmpegExecutor } from "./ffmpegExecutor";
import * as proxy from "./previewProxy";
import { renderBannerProxy, renderSourceProxy } from "./previewProxy";
import { resolveBanner } from "./banner";
import type { MediaInfo, ResolvedBanner } from "../core/types";

function ffmpeg(args: string[]): void {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { encoding: "buffer" });
  if (r.status !== 0) throw new Error("ffmpeg failed: " + r.stderr.toString());
}

interface Streams { video: Record<string, string>; audio: Record<string, string> | undefined; keyframes: number }

/** What a finished proxy file says about itself. */
function inspect(path: string): Streams {
  const probe = spawnSync(FFPROBE, ["-v", "quiet", "-print_format", "json", "-show_streams", path], { encoding: "utf8" });
  const streams: Record<string, string>[] = JSON.parse(probe.stdout).streams;
  const frames = spawnSync(FFPROBE, ["-v", "quiet", "-select_streams", "v:0", "-show_entries", "frame=key_frame", "-of", "csv=p=0", path], { encoding: "utf8" });
  return {
    video: streams.find((s) => s.codec_type === "video") ?? {},
    audio: streams.find((s) => s.codec_type === "audio"),
    keyframes: frames.stdout.split("\n").filter((l) => l.trim() === "1").length,
  };
}

let dir = "";
const f = (name: string) => join(dir, name);
const executor = new FfmpegExecutor();
const probe = (path: string) => executor.probe(path);
const leftovers = () => readdirSync(tmpdir()).filter((n) => n.startsWith("unique-proxy-"));

/** The proxy bytes written back to disk, so ffprobe and ffmpeg can look at them. */
function save(name: string, bytes: Uint8Array): string {
  writeFileSync(f(name), bytes);
  return f(name);
}

/** The first frame of a webm proxy as RGBA, read with the decoder that keeps alpha. */
function firstFrame(path: string, width: number, height: number): (x: number, y: number) => number[] {
  const r = spawnSync(FFMPEG, ["-v", "error", "-c:v", "libvpx-vp9", "-i", path, "-frames:v", "1", "-vf", "format=rgba", "-f", "rawvideo", "-"], { maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return (x, y) => Array.from(r.stdout.subarray((y * width + x) * 4, (y * width + x) * 4 + 4));
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "proxy-test-"));
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1281x721:d=4:r=60", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", f("big.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=321x241:d=2:r=15", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-an", f("small-odd.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:d=6:r=15,noise=alls=100:allf=t", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-c:v", "libx264", "-crf", "10", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", f("noisy.mp4")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x240:d=2:r=25", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-color_primaries", "smpte170m", "-colorspace", "smpte170m", "-color_trc", "smpte170m", "-an", f("bt601.mp4")]);
  // A pale gold box on a flat backdrop, with sound: the colour a key that is
  // too loose lets the footage show through.
  const box = "drawbox=x=100:y=80:w=120:h=80:color=0xffe680:t=fill";
  ffmpeg(["-f", "lavfi", "-i", `color=c=0x00ff00:s=320x240:d=1:r=10,${box},format=yuv420p`, "-f", "lavfi", "-i", "sine=frequency=880:duration=1", "-c:v", "libx264", "-c:a", "aac", "-shortest", f("green-sound.mp4")]);
  // drawbox does not write alpha, so the opaque box is laid over a transparent frame.
  ffmpeg(["-f", "lavfi", "-i", "color=c=black@0.0:s=320x240:d=1:r=10,format=yuva420p", "-f", "lavfi", "-i", "color=c=0xffe680:s=120x80:d=1:r=10,format=yuva420p", "-filter_complex", "[0][1]overlay=100:80:format=auto,format=yuva420p", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", f("alpha.webm")]);
  ffmpeg(["-f", "lavfi", "-i", "testsrc=s=320x240:d=1:r=10,format=yuv420p", "-c:v", "libx264", f("opaque.mp4")]);
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe("renderSourceProxy", () => {
  test("shrinks to 960 on the long side with even dimensions and says the size", async () => {
    const info = await probe(f("big.mp4"));
    const proxy = await renderSourceProxy(f("big.mp4"), info);
    const { video } = inspect(save("big.proxy.mp4", proxy.bytes));
    expect([proxy.width, proxy.height]).toEqual([960, 540]);
    expect([Number(video.width), Number(video.height)]).toEqual([960, 540]);
  });

  test("never upscales, and rounds an odd size down to an even one", async () => {
    const proxy = await renderSourceProxy(f("small-odd.mp4"), await probe(f("small-odd.mp4")));
    expect([proxy.width, proxy.height]).toEqual([320, 240]);
  });

  test("writes H.264 yuv420p, at most 30 fps, tagged BT.709", async () => {
    const proxy = await renderSourceProxy(f("big.mp4"), await probe(f("big.mp4")));
    const { video } = inspect(save("tags.mp4", proxy.bytes));
    expect(video).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", color_space: "bt709" });
    const [n, d] = video.avg_frame_rate.split("/").map(Number);
    expect(n / d).toBeLessThanOrEqual(30.01);
  });

  test("brings a BT.601 source to BT.709", async () => {
    const proxy = await renderSourceProxy(f("bt601.mp4"), await probe(f("bt601.mp4")));
    expect(inspect(save("bt601.proxy.mp4", proxy.bytes)).video.color_space).toBe("bt709");
  });

  test("has a keyframe about every half second so scrubbing is quick", async () => {
    const proxy = await renderSourceProxy(f("big.mp4"), await probe(f("big.mp4")));
    expect(inspect(save("gop.mp4", proxy.bytes)).keyframes).toBeGreaterThanOrEqual(7);
  });

  test("keeps the sound as AAC when the source has some, and has none otherwise", async () => {
    const withSound = await renderSourceProxy(f("big.mp4"), await probe(f("big.mp4")));
    expect(inspect(save("sound.mp4", withSound.bytes)).audio?.codec_name).toBe("aac");
    const silent = await renderSourceProxy(f("small-odd.mp4"), await probe(f("small-odd.mp4")));
    expect(inspect(save("silent.mp4", silent.bytes)).audio).toBeUndefined();
  });

  test("caps the bitrate so even noise stays small", async () => {
    const out = await renderSourceProxy(f("noisy.mp4"), await probe(f("noisy.mp4")));
    // 6 s at the 2500 kbit/s cap and 48 kbit/s sound is about 1.9 MB; the limit leaves room for the encoder's overshoot.
    expect(out.bytes.length).toBeLessThan(2_600_000);
    // and the old 450 kbit/s ceiling no longer binds a short clip
    expect(out.bytes.length).toBeGreaterThan(600_000);
  });

  test("a short clip gets a generous rate, a long one is held to about 40 MB in total", () => {
    expect(proxy.sourceMaxrateKbps(20)).toBe(2500);
    const tenMinutes = proxy.sourceMaxrateKbps(600);
    expect(tenMinutes).toBeLessThan(500);
    // video and the 48 kbit/s sound together, in megabytes
    expect(((tenMinutes + 48) * 600) / 8 / 1000).toBeLessThanOrEqual(41);
    expect(proxy.sourceMaxrateKbps(150)).toBeLessThan(2500);
  });

  test("starts playing from the first byte read (faststart)", async () => {
    const proxy = await renderSourceProxy(f("small-odd.mp4"), await probe(f("small-odd.mp4")));
    const text = Buffer.from(proxy.bytes);
    expect(text.indexOf("moov")).toBeGreaterThan(0);
    expect(text.indexOf("moov")).toBeLessThan(text.indexOf("mdat"));
  });

  test("removes its temp folder when it succeeds", async () => {
    const before = leftovers();
    await renderSourceProxy(f("small-odd.mp4"), await probe(f("small-odd.mp4")));
    expect(leftovers()).toEqual(before);
  });

  test("a stop kills ffmpeg, rejects, and still removes its temp folder", async () => {
    const before = leftovers();
    const controller = new AbortController();
    const running = renderSourceProxy(f("noisy.mp4"), await probe(f("noisy.mp4")), controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(running).rejects.toThrow();
    expect(leftovers()).toEqual(before);
  });

  test("an already stopped signal does not start ffmpeg", async () => {
    const before = leftovers();
    const controller = new AbortController();
    controller.abort();
    await expect(renderSourceProxy(f("big.mp4"), await probe(f("big.mp4")), controller.signal)).rejects.toThrow();
    expect(leftovers()).toEqual(before);
  });

  test("removes its temp folder when ffmpeg fails", async () => {
    const before = leftovers();
    const info: MediaInfo = { kind: "video", durationSec: 1, width: 320, height: 240, hasAudio: false };
    await expect(renderSourceProxy(f("absent.mp4"), info)).rejects.toThrow();
    expect(leftovers()).toEqual(before);
  });
});

describe("renderBannerProxy", () => {
  const banner = (path: string) => resolveBanner({ path, atSec: 0, volume: 1, pauseVideo: false }, probe);

  test("keys a flat backdrop out: transparent outside, the gold untouched inside", async () => {
    const resolved = await banner(f("green-sound.mp4"));
    expect(resolved.key.mode).toBe("chroma");
    const proxy = await renderBannerProxy(resolved);
    const px = firstFrame(save("keyed.webm", proxy.bytes), proxy.width, proxy.height);
    expect(px(2, 2)[3]).toBe(0);
    const [r, g, b, a] = px(160, 120);
    // Near opaque, not exactly: the proxy's alpha plane is lossy VP9. A key that
    // is too loose gives about 175 here.
    expect(a).toBeGreaterThan(240);
    // pale gold is (255, 230, 128): red on top, green below it, blue lowest
    expect(r).toBeGreaterThan(200);
    expect(g).toBeGreaterThan(150);
    expect(g).toBeLessThan(r);
    expect(b).toBeLessThan(160);
  });

  test("keeps the transparency of an alpha file", async () => {
    const resolved = await banner(f("alpha.webm"));
    expect(resolved.key.mode).toBe("alpha");
    const proxy = await renderBannerProxy(resolved);
    const px = firstFrame(save("alpha.proxy.webm", proxy.bytes), proxy.width, proxy.height);
    expect(px(2, 2)[3]).toBe(0);
    expect(px(160, 120)[3]).toBe(255);
  });

  test("writes VP9 with an alpha plane, at most 960 on the long side", async () => {
    const proxy = await renderBannerProxy(await banner(f("green-sound.mp4")));
    const { video } = inspect(save("shape.webm", proxy.bytes));
    expect(video.codec_name).toBe("vp9");
    const marked = spawnSync(FFPROBE, ["-v", "quiet", "-show_entries", "stream_tags=alpha_mode", "-of", "csv=p=0", f("shape.webm")], { encoding: "utf8" });
    expect(marked.stdout.trim()).toBe("1");
    expect(Math.max(proxy.width, proxy.height)).toBeLessThanOrEqual(960);
  });

  test("shrinks a big banner to 960 and never upscales a small one", async () => {
    const small = await renderBannerProxy(await banner(f("green-sound.mp4")));
    expect([small.width, small.height]).toEqual([320, 240]);
    const big: ResolvedBanner = {
      path: f("big.mp4"), atSec: 0, volume: 1, pauseVideo: false,
      info: await probe(f("big.mp4")), key: { mode: "opaque" },
    };
    const proxy = await renderBannerProxy(big);
    expect([proxy.width, proxy.height]).toEqual([960, 540]);
  });

  test("keeps the banner's sound as Opus, and has none when the banner has none", async () => {
    const withSound = await renderBannerProxy(await banner(f("green-sound.mp4")));
    expect(inspect(save("opus.webm", withSound.bytes)).audio?.codec_name).toBe("opus");
    const silent = await renderBannerProxy(await banner(f("opaque.mp4")));
    expect(inspect(save("quiet.webm", silent.bytes)).audio).toBeUndefined();
  });

  test("removes its temp folder, also after a stop", async () => {
    const before = leftovers();
    const resolved = await banner(f("green-sound.mp4"));
    await renderBannerProxy(resolved);
    const controller = new AbortController();
    controller.abort();
    await expect(renderBannerProxy(resolved, controller.signal)).rejects.toThrow();
    expect(leftovers()).toEqual(before);
  });
});
