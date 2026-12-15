import { expect, test } from "bun:test";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { PreviewResult } from "../../../electron/ipc";
import { useClip } from "./useClip";

const clip = (durationSec: number): PreviewResult => ({ bytes: new Uint8Array([1]), width: 2, height: 2, durationSec, hasAudio: false });

test("a slow answer for the previous file never replaces the newer one", async () => {
  const revoked: string[] = [];
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;
  let made = 0;
  URL.createObjectURL = () => `blob:test-${++made}`;
  URL.revokeObjectURL = (u) => void revoked.push(u);
  const waiting = new Map<string, (r: PreviewResult) => void>();
  const load = (path: string) => new Promise<PreviewResult>((resolve) => waiting.set(path, resolve));
  const { result, rerender } = renderHook(({ path }) => useClip(path, "source", load), { initialProps: { path: "a.mp4" } });
  rerender({ path: "b.mp4" });
  await act(async () => {
    waiting.get("b.mp4")!(clip(2));
  });
  await waitFor(() => expect(result.current.status).toBe("ready"));
  await act(async () => {
    waiting.get("a.mp4")!(clip(1));
  });
  expect(result.current.status === "ready" && result.current.durationSec).toBe(2);
  // the late answer made no URL at all, so nothing is left to revoke for it
  expect(made).toBe(1);
  expect(revoked).toHaveLength(0);
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});

test("the host is told when a clip that is still being prepared is no longer wanted", async () => {
  const cancelled: string[] = [];
  const load = () => new Promise<PreviewResult>(() => {});
  const { rerender } = renderHook(({ path }) => useClip(path, "banner", load, (kind) => void cancelled.push(kind)), {
    initialProps: { path: "a.webm" as string | null },
  });
  expect(cancelled).toEqual([]);
  rerender({ path: null });
  expect(cancelled).toEqual(["banner"]);
});

test("the host is told when the player goes away while a clip is being prepared", () => {
  const cancelled: string[] = [];
  const { unmount } = renderHook(() => useClip("a.mp4", "source", () => new Promise<PreviewResult>(() => {}), (k) => void cancelled.push(k)));
  unmount();
  expect(cancelled).toEqual(["source"]);
});

test("a clip that has already arrived needs no cancelling when it is let go", async () => {
  const cancelled: string[] = [];
  const realCreate = URL.createObjectURL;
  const realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
  const { result, unmount } = renderHook(() => useClip("a.mp4", "source", async () => clip(1), (k) => void cancelled.push(k)));
  await waitFor(() => expect(result.current.status).toBe("ready"));
  unmount();
  expect(cancelled).toEqual([]);
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});
