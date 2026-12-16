import { test, expect } from "bun:test";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { AdvancedPanel } from "./AdvancedPanel";

import type { AdvancedValue } from "./AdvancedPanel";

const base: AdvancedValue = {
  keepTrendAudio: false,
  allowMirror: false,
  targetDistance: 90,
  strength: 1.0,
  identity: "iphone",
  edgeMode: "auto",
  firstFrame: "off",
  cover: null,
  frame: false,
  frameDelaySec: 0,
  videoVolume: 1,
  capcutMark: false,
  distortion: false,
  distortionAxis: "h",
  distortionStrength: 0.5,
};

/** The panel with the pick callback wired, for the tests that click it. */
function renderPanel(
  kind: "video" | "photo",
  value: AdvancedValue,
  onChange: (v: AdvancedValue) => void = () => {},
  onPickCover: () => void = () => {},
  poster: string | null = null
) {
  return render(
    <AdvancedPanel kind={kind} value={value} onChange={onChange} onPickCover={onPickCover} poster={poster} />
  );
}

test("a photo keeps the identity control", () => {
  render(<AdvancedPanel kind="photo" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(screen.getByRole("radiogroup", { name: IDENTITY_LABEL })).toBeDefined();
});

test("the edge control also shows for a video when stills are in the same list", () => {
  render(<AdvancedPanel kind="video" alsoPhoto value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(screen.getByLabelText("Keep frame edges")).toBeDefined();
});

const EDGES_LABEL = "Keep frame edges";

test("the edge control is hidden for a video, which is re-framed by its format", () => {
  render(<AdvancedPanel kind="video" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(screen.queryByLabelText(EDGES_LABEL)).toBeNull();
});

test("the edge control is shown for a video once its first frame is a photo, because it applies to the cover", () => {
  // The route hands the cover the same `edgeMode` a still gets, so a setting
  // that reaches the render must be on screen — otherwise a «Always» left
  // over from a still would pad the cover with no visible reason.
  renderPanel("video", { ...base, firstFrame: "photo" });
  expect(screen.getByLabelText(EDGES_LABEL)).toBeDefined();
});

test("the edge control stays hidden for a video whose first frame is black", () => {
  renderPanel("video", { ...base, firstFrame: "black" });
  expect(screen.queryByLabelText(EDGES_LABEL)).toBeNull();
});

test("the edge control is shown for a photo", () => {
  render(<AdvancedPanel kind="photo" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(screen.getByLabelText(EDGES_LABEL)).toBeDefined();
});

test("the edge control shows the mode it was given", () => {
  render(<AdvancedPanel kind="photo" value={{ ...base, edgeMode: "fit" }} onChange={() => {}} onPickCover={() => {}} />);
  const select = screen.getByLabelText(EDGES_LABEL);
  expect(select instanceof HTMLSelectElement ? select.value : "").toBe("fit");
});

test("choosing to always keep the edges asks for fit", () => {
  let v: AdvancedValue = { ...base };
  render(<AdvancedPanel kind="photo" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.change(screen.getByLabelText(EDGES_LABEL), { target: { value: "fit" } });
  expect(v.edgeMode).toBe("fit");
});

test("choosing never to keep the edges asks for crop", () => {
  let v: AdvancedValue = { ...base };
  render(<AdvancedPanel kind="photo" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.change(screen.getByLabelText(EDGES_LABEL), { target: { value: "crop" } });
  expect(v.edgeMode).toBe("crop");
});

test("choosing auto hands the decision back to the picture", () => {
  let v: AdvancedValue = { ...base, edgeMode: "crop" };
  render(<AdvancedPanel kind="photo" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.change(screen.getByLabelText(EDGES_LABEL), { target: { value: "auto" } });
  expect(v.edgeMode).toBe("auto");
});

test("the edge control offers exactly the three modes and nothing else", () => {
  // A fourth option would have no meaning anywhere below, and a missing one
  // would be a mode the user can never reach.
  render(<AdvancedPanel kind="photo" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  const select = screen.getByLabelText(EDGES_LABEL);
  const values =
    select instanceof HTMLSelectElement ? [...select.options].map((o) => o.value) : [];
  expect(values.sort()).toEqual(["auto", "crop", "fit"]);
});

/**
 * The «Black first frame» switch became a three-way choice: what a copy
 * opens on. Same segmented control as the identity row, so all three are
 * visible at once and the one that needs a file — Photo — has a row of its
 * own that appears only when it is chosen.
 */
const FIRST_FRAME_LABEL = "First frame";
const FIRST_FRAME_OPTIONS = ["Off", "Black", "Photo"];
const PICK_LABEL = "Choose photo";

const firstFrameRadios = (): HTMLElement[] =>
  within(screen.getByRole("radiogroup", { name: FIRST_FRAME_LABEL })).getAllByRole("radio");

test("the first-frame control offers exactly the three modes, in order, for a video", () => {
  renderPanel("video", { ...base });
  expect(firstFrameRadios().map((r) => r.textContent)).toEqual(FIRST_FRAME_OPTIONS);
});

test("the first-frame control is hidden for a photo, which has one frame to replace", () => {
  renderPanel("photo", { ...base });
  expect(screen.queryByRole("radiogroup", { name: FIRST_FRAME_LABEL })).toBeNull();
  expect(screen.queryByText(PICK_LABEL)).toBeNull();
});

test("the old black-first-frame switch is gone", () => {
  renderPanel("video", { ...base });
  expect(screen.queryByLabelText("Black first frame")).toBeNull();
});

test.each([
  ["off", "Off"],
  ["black", "Black"],
  ["photo", "Photo"],
] as const)("the selected first-frame mode %s carries aria-checked and the others do not", (firstFrame, label) => {
  renderPanel("video", { ...base, firstFrame });
  for (const r of firstFrameRadios()) {
    expect(r.getAttribute("aria-checked")).toBe(r.textContent === label ? "true" : "false");
  }
});

test.each([
  ["Black", "black"],
  ["Photo", "photo"],
  ["Off", "off"],
] as const)("choosing %s asks for the %s first frame", (label, firstFrame) => {
  let v: AdvancedValue = { ...base, firstFrame: firstFrame === "off" ? "black" : "off" };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.click(within(screen.getByRole("radiogroup", { name: FIRST_FRAME_LABEL })).getByRole("radio", { name: label }));
  expect(v.firstFrame).toBe(firstFrame);
});

test("choosing a first-frame mode changes nothing else", () => {
  let v: AdvancedValue = { ...base, allowMirror: true, strength: 1.3 };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.click(within(screen.getByRole("radiogroup", { name: FIRST_FRAME_LABEL })).getByRole("radio", { name: "Photo" }));
  expect(v).toEqual({ ...base, allowMirror: true, strength: 1.3, firstFrame: "photo" });
});

test("the pick row is absent until Photo is chosen", () => {
  for (const firstFrame of ["off", "black"] as const) {
    const { unmount } = renderPanel("video", { ...base, firstFrame });
    expect(screen.queryByText(PICK_LABEL)).toBeNull();
    unmount();
  }
});

test("with Photo chosen, the pick row offers a button that asks the host for a picture", () => {
  let picked = 0;
  renderPanel("video", { ...base, firstFrame: "photo" }, () => {}, () => picked++);
  fireEvent.click(screen.getByRole("button", { name: PICK_LABEL }));
  expect(picked).toBe(1);
});

test("with Photo chosen and no picture yet, the row says so and shows no thumbnail", () => {
  renderPanel("video", { ...base, firstFrame: "photo", cover: null });
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText(/no photo chosen/i)).toBeDefined();
});

test("once a picture is chosen, the row shows its thumbnail and its file name", () => {
  const cover = { path: "/Users/alex/Pictures/cover one.jpg", thumb: "data:image/jpeg;base64,AAAA" };
  renderPanel("video", { ...base, firstFrame: "photo", cover });
  const img = screen.getByRole("img");
  expect(img.getAttribute("src")).toBe(cover.thumb);
  expect(screen.getByText("cover one.jpg")).toBeDefined();
  expect(screen.queryByText(/no photo chosen/i)).toBeNull();
});

test("the pick button is disabled while a batch runs, so a refused pick cannot clobber the batch state", () => {
  let picked = 0;
  render(
    <AdvancedPanel
      kind="video"
      value={{ ...base, firstFrame: "photo" }}
      onChange={() => {}}
      onPickCover={() => picked++}
      pickCoverDisabled
    />
  );
  const button = screen.getByRole("button", { name: PICK_LABEL });
  expect(button instanceof HTMLButtonElement ? button.disabled : null).toBe(true);
  fireEvent.click(button);
  expect(picked).toBe(0);
});

test("a picture already chosen stays on the value when the mode is switched away and back", () => {
  // The panel does not clear the cover on a mode change: the value is the
  // caller's, and a user flicking to Black to compare should not have to
  // pick the file again.
  const cover = { path: "/p/cover.jpg", thumb: "data:image/jpeg;base64,AAAA" };
  let v: AdvancedValue = { ...base, firstFrame: "photo", cover };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.click(within(screen.getByRole("radiogroup", { name: FIRST_FRAME_LABEL })).getByRole("radio", { name: "Black" }));
  expect(v.cover).toEqual(cover);
});

/**
 * The iPhone metadata switch became a three-way choice: what a copy says
 * about itself. A segmented control rather than a select, so all three are
 * visible at once and the odd one — Clean, which is neither on nor off —
 * has a place to be.
 */
const IDENTITY_LABEL = "Metadata";
const IDENTITY_OPTIONS = ["Engine", "iPhone", "Clean"];

const radios = (): HTMLElement[] =>
  within(screen.getByRole("radiogroup", { name: IDENTITY_LABEL })).getAllByRole("radio");

test("the identity control offers exactly the three modes, in order", () => {
  render(<AdvancedPanel kind="video" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(radios().map((r) => r.textContent)).toEqual(IDENTITY_OPTIONS);
});

test("the identity control is shown for a photo as well as a video", () => {
  render(<AdvancedPanel kind="photo" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  expect(radios().map((r) => r.textContent)).toEqual(IDENTITY_OPTIONS);
});

test.each([
  ["engine", "Engine"],
  ["iphone", "iPhone"],
  ["clean", "Clean"],
] as const)("the selected mode %s carries aria-checked and the others do not", (identity, label) => {
  render(<AdvancedPanel kind="video" value={{ ...base, identity }} onChange={() => {}} onPickCover={() => {}} />);
  for (const r of radios()) {
    expect(r.getAttribute("aria-checked")).toBe(r.textContent === label ? "true" : "false");
  }
});

test.each([
  ["Clean", "clean"],
  ["Engine", "engine"],
  ["iPhone", "iphone"],
] as const)("choosing %s asks for %s", (label, identity) => {
  let v: AdvancedValue = { ...base, identity: identity === "iphone" ? "engine" : "iphone" };
  render(<AdvancedPanel kind="video" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.click(screen.getByRole("radio", { name: label }));
  expect(v.identity).toBe(identity);
});

test("choosing a mode changes nothing else", () => {
  let v: AdvancedValue = { ...base, allowMirror: true, strength: 1.3 };
  render(<AdvancedPanel kind="video" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.click(screen.getByRole("radio", { name: "Clean" }));
  expect(v).toEqual({ ...base, allowMirror: true, strength: 1.3, identity: "clean" });
});

test("the info glyph is a focusable control described by the tooltip", () => {
  // Hover is not the only way in: a keyboard user reaches the glyph by Tab
  // and a screen reader reads what `aria-describedby` points at.
  render(<AdvancedPanel kind="video" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  const info = screen.getByRole("button", { name: /modes/i });
  expect(info.tabIndex).toBe(0);
  const id = info.getAttribute("aria-describedby") ?? "";
  expect(id).not.toBe("");
  const tip = document.getElementById(id);
  expect(tip).not.toBeNull();
  expect(tip?.getAttribute("role")).toBe("tooltip");
});

test("the tooltip explains all three modes", () => {
  render(<AdvancedPanel kind="video" value={{ ...base }} onChange={() => {}} onPickCover={() => {}} />);
  const tip = screen.getByRole("tooltip", { hidden: true });
  for (const option of IDENTITY_OPTIONS) expect(tip.textContent).toContain(option);
  expect(tip.textContent).toContain("ffmpeg");
});

test("the info glyph does not steal the choice: clicking it changes nothing", () => {
  let v: AdvancedValue = { ...base };
  const before = { ...v };
  render(<AdvancedPanel kind="video" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /modes/i }));
  expect(v).toEqual(before);
});

const CAPCUT_LABEL = "CapCut mark";

test("a video in iPhone mode offers the CapCut-mark switch, off by default", () => {
  render(<AdvancedPanel kind="video" value={{ ...base, identity: "iphone" }} onChange={() => {}} onPickCover={() => {}} />);
  const sw = screen.getByLabelText(CAPCUT_LABEL);
  expect(sw instanceof HTMLInputElement && sw.checked).toBe(false);
});

test("switching the CapCut mark on puts it in the settings", () => {
  let v: AdvancedValue = { ...base, identity: "iphone" };
  render(<AdvancedPanel kind="video" value={v} onChange={(x) => (v = x)} onPickCover={() => {}} />);
  fireEvent.click(screen.getByLabelText(CAPCUT_LABEL));
  expect(v.capcutMark).toBe(true);
});

test.each(["engine", "clean"] as const)(
  "the CapCut-mark switch is hidden for a video in %s mode, where the mark means nothing",
  (identity) => {
    render(<AdvancedPanel kind="video" value={{ ...base, identity }} onChange={() => {}} onPickCover={() => {}} />);
    expect(screen.queryByLabelText(CAPCUT_LABEL)).toBeNull();
  }
);

test("the CapCut-mark switch is hidden for a photo, the mark being a video-container key", () => {
  render(<AdvancedPanel kind="photo" value={{ ...base, identity: "iphone" }} onChange={() => {}} onPickCover={() => {}} />);
  expect(screen.queryByLabelText(CAPCUT_LABEL)).toBeNull();
});

// ── «Distortion»: toggle, axis, strength, live preview ──────────────────────

const AXIS_LABEL = "Tilt axis";
const TILT_STRENGTH_LABEL = "Tilt strength";

test("a video offers the distortion toggle, off by default", () => {
  renderPanel("video", { ...base });
  const toggle = screen.getByLabelText("Distortion");
  expect(toggle).toBeDefined();
  expect((toggle as HTMLInputElement).checked).toBe(false);
});

test("a photo does not offer the distortion toggle", () => {
  renderPanel("photo", { ...base });
  expect(screen.queryByLabelText("Distortion")).toBeNull();
});

test("with distortion off, the axis, the strength and the preview are hidden", () => {
  const { container } = renderPanel("video", { ...base, distortion: false });
  expect(screen.queryByRole("radiogroup", { name: AXIS_LABEL })).toBeNull();
  expect(screen.queryByLabelText(TILT_STRENGTH_LABEL)).toBeNull();
  expect(container.querySelector(".tilt-preview")).toBeNull();
});

test("switching distortion on puts distortion: true in the value", () => {
  let v: AdvancedValue = { ...base };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.click(screen.getByLabelText("Distortion"));
  expect(v.distortion).toBe(true);
});

test("with distortion on, the axis control offers the three axes in order, and the strength slider shows", () => {
  renderPanel("video", { ...base, distortion: true });
  const group = screen.getByRole("radiogroup", { name: AXIS_LABEL });
  const labels = within(group).getAllByRole("radio").map((r) => r.textContent);
  expect(labels).toEqual(["Horizontal", "Vertical", "Both"]);
  expect(screen.getByLabelText(TILT_STRENGTH_LABEL)).toBeDefined();
});

test("choosing Vertical puts distortionAxis: v in the value", () => {
  let v: AdvancedValue = { ...base, distortion: true };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.click(within(screen.getByRole("radiogroup", { name: AXIS_LABEL })).getByText("Vertical"));
  expect(v.distortionAxis).toBe("v");
});

test("moving the tilt slider puts distortionStrength in the value and shows it as a percentage", () => {
  let v: AdvancedValue = { ...base, distortion: true };
  renderPanel("video", v, (x) => (v = x));
  fireEvent.change(screen.getByLabelText(TILT_STRENGTH_LABEL), { target: { value: "0.8" } });
  expect(v.distortionStrength).toBeCloseTo(0.8, 5);
  expect(screen.getByText("50%")).toBeDefined();
});

test("the preview shows the poster frame, hidden from assistive tech", () => {
  const poster = "data:image/jpeg;base64,POSTER";
  const { container } = renderPanel("video", { ...base, distortion: true }, () => {}, () => {}, poster);
  const preview = container.querySelector(".tilt-preview");
  expect(preview?.getAttribute("aria-hidden")).toBe("true");
  expect(preview?.querySelector("img")?.getAttribute("src")).toBe(poster);
});

test("without a poster the preview is a placeholder block, not an image", () => {
  const { container } = renderPanel("video", { ...base, distortion: true });
  expect(container.querySelector(".tilt-preview img")).toBeNull();
  expect(container.querySelector(".tilt-preview-frame")).not.toBeNull();
});

test("the preview tilts about the chosen axis and follows the strength", () => {
  const frameTransform = (v: AdvancedValue) => {
    const { container, unmount } = renderPanel("video", v);
    const t = (container.querySelector(".tilt-preview-frame") as HTMLElement).style.transform;
    unmount();
    return t;
  };
  const on = { ...base, distortion: true };
  const h = frameTransform({ ...on, distortionAxis: "h", distortionStrength: 1 });
  const v = frameTransform({ ...on, distortionAxis: "v", distortionStrength: 1 });
  const both = frameTransform({ ...on, distortionAxis: "both", distortionStrength: 1 });
  expect(h).toContain("rotateY(18deg)");
  expect(h).not.toContain("rotateX");
  expect(v).toContain("rotateX(18deg)");
  expect(v).not.toContain("rotateY");
  expect(both).toContain("rotateX(12deg)");
  expect(both).toContain("rotateY(12deg)");
  expect(frameTransform({ ...on, distortionAxis: "h", distortionStrength: 0.5 })).toContain("rotateY(9deg)");
});
