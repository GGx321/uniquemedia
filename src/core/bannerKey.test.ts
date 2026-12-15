import { expect, test } from "bun:test";
import { bannerKeyFilter } from "./bannerKey";

test("a chroma banner is keyed with the measured colour and no despill", () => {
  expect(bannerKeyFilter({ mode: "chroma", color: "0x12ff08" })).toBe("chromakey=0x12ff08:0.25:0.08");
});

test("an alpha or opaque banner has no key to apply", () => {
  expect(bannerKeyFilter({ mode: "alpha", decoder: null })).toBeNull();
  expect(bannerKeyFilter({ mode: "opaque" })).toBeNull();
});
