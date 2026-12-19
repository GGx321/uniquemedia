import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createBackends, outputName, routeForInput, uniquifyRoute } from "./node/mediaRoute";
import { arg, parseStartOptions } from "./cliArgs";

async function main() {
  const argv = process.argv;
  const input = argv[2];
  if (!input || input.startsWith("--")) {
    console.error("usage: uniquify <input.mp4|input.jpg> --count N [--strength 1.0] " +
      "[--format original|reels|feed|square] [--edges crop|fit|auto] [--out DIR] " +
      "[--target 45] [--seed 1] [--identity engine|iphone|clean] " +
      "[--first-frame off|black|photo] [--cover <image>] [--frame on|off] [--frame-bg nature|first-frame|video]\n" +
      "[--capcut-mark] " +
      "[--distort] [--distort-axis h|v|both] [--distort-strength 0..1]\n" +
      "  --capcut-mark (video, iphone identity only) adds a CapCut/vicut export mark; off by default.\n" +
      "  --format defaults to reels for video and original for photo, so a still keeps its framing.\n" +
      "  --edges says how a still carries its shift at the frame edge: crop cuts an off-centre\n" +
      "  window out, fit shrinks the picture and pads it back so nothing is lost, auto decides\n" +
      "  from the picture (the default). For video it applies to the cover, if there is one.\n" +
      "  --identity says what a copy claims about itself: engine leaves ffmpeg's own signature,\n" +
      "  iphone (the default) makes it look shot on an iPhone, clean leaves no metadata at all.\n" +
      "  --no-spoof is the old spelling of --identity engine and still works.\n" +
      "  --first-frame says what every video copy opens on: off (the default) leaves the footage,\n" +
      "  black paints one pure black frame, photo puts the --cover image there — run through the\n" +
      "  photo recipe with each copy's own seed, then fitted to the video. Ignored for a still.\n" +
      "  --frame on puts every video copy in a frame: scaled to 90-95% of the canvas (the\n" +
      "  --format size, 9:16 for original), kept off the edges, at a random offset, over a\n" +
      "  random nature background from the bundled pack. Off by default.\n" +
      "  --frame-bg says what that frame sits on: nature (the default) is the pack's picture,\n" +
      "  first-frame the copy's own first frame blurred and held, video its own footage blurred\n" +
      "  and playing. Only with --frame on.\n" +
      "  --distort (video only) leans every copy in perspective, as if shot at a slight angle;\n" +
      "  --distort-axis h|v|both picks the axis (h by default), --distort-strength 0..1 sets how far\n" +
      "  (0.5 by default, 1 is a ~10% lean). The direction is drawn per copy. Off by default.\n" +
      "  --black-first-frame is the old spelling of --first-frame black and still works.");
    process.exit(1);
  }

  const count = Number(arg(argv, "count", "5"));
  const outDir = arg(argv, "out", "out")!;
  const seedBase = Number(arg(argv, "seed", String(Math.floor(Date.now() % 1e6))));

  // The kind comes from the file's own bytes: a `.jpg` that is really an MP4
  // still goes down the video path. It is resolved before the options are built
  // because one of them — the export format — defaults differently per medium.
  const route = await routeForInput(input, createBackends());

  const opts = parseStartOptions(argv, route);

  // After the options: a line the parser refuses leaves no directory behind.
  mkdirSync(outDir, { recursive: true });

  const results = await uniquifyRoute(route, input, opts, count, {
    seedBase,
    nowMs: Date.now(),
    outputPath: (i) => join(outDir, outputName("copy", i, route)),
    onProgress: (i, attempt) =>
      process.stdout.write(`\rcopy ${i + 1}/${count} (attempt ${attempt + 1})   `),
  });

  process.stdout.write("\n");
  for (const r of results) {
    const tag = r.verify?.passed ? "OK " : "WARN";
    console.log(`[${tag}] copy ${r.index + 1}: distance=${r.verify?.minDistance} -> ${r.outputPath}`);
  }
  const passed = results.filter((r) => r.verify?.passed).length;
  console.log(`done: ${passed}/${results.length} passed target ${opts.targetDistance}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
