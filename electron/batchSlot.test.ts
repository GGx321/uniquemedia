import { test, expect } from "bun:test";
import { createBatchSlot } from "./batchSlot";

/** A batch that renders until its signal aborts, then takes `settleMs` to wind down. */
function stoppable(log: string[], name: string, settleMs = 30) {
  return (signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      log.push(`${name} start`);
      signal.addEventListener("abort", () => {
        log.push(`${name} abort`);
        setTimeout(() => {
          log.push(`${name} settled`);
          resolve();
        }, settleMs);
      });
    });
}

test("a new batch aborts the running one and starts only after it has settled", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  const first = slot.run(stoppable(log, "A"));
  await Bun.sleep(5);
  const second = slot.run(async () => { log.push("B start"); });
  await Promise.all([first, second]);
  expect(log).toEqual(["A start", "A abort", "A settled", "B start"]);
});

test("Stop reaches the newest batch even though an older one was still winding down when it started", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  const a = slot.run(stoppable(log, "A", 20));
  await Bun.sleep(5);
  const b = slot.run(stoppable(log, "B", 5));
  await Bun.sleep(60);
  slot.stop();
  await Promise.all([a, b]);
  expect(log).toEqual(["A start", "A abort", "A settled", "B start", "B abort", "B settled"]);
});

test("a batch that was replaced before it could start never starts", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  const a = slot.run(stoppable(log, "A", 40));
  await Bun.sleep(5);
  const b = slot.run(async () => { log.push("B start"); });
  const c = slot.run(async () => { log.push("C start"); });
  await Promise.all([a, b, c]);
  expect(log).not.toContain("B start");
  expect(log).toContain("C start");
});

test("the abort hook runs whenever a batch is aborted, by Stop or by a newer batch", async () => {
  let aborts = 0;
  const slot = createBatchSlot(() => { aborts++; });
  const a = slot.run(stoppable([], "A", 5));
  await Bun.sleep(5);
  slot.stop();
  await a;
  expect(aborts).toBe(1);
  const b = slot.run(stoppable([], "B", 5));
  await Bun.sleep(5);
  const c = slot.run(async () => {});
  await Promise.all([b, c]);
  expect(aborts).toBe(2);
});

test("close aborts the running batch and resolves only after it has settled", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  const a = slot.run(stoppable(log, "A", 30));
  await Bun.sleep(5);
  await slot.close();
  log.push("closed");
  await a;
  expect(log).toEqual(["A start", "A abort", "A settled", "closed"]);
});

test("a batch asked for after close never starts", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  await slot.close();
  await slot.run(async () => { log.push("B start"); });
  expect(log).toEqual([]);
});

test("a batch replaced while close waits never starts", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  const a = slot.run(stoppable(log, "A", 30));
  await Bun.sleep(5);
  const closing = slot.close();
  const late = slot.run(async () => { log.push("late start"); });
  await Promise.all([a, closing, late]);
  expect(log).not.toContain("late start");
});

test("close with nothing running resolves at once", async () => {
  await createBatchSlot().close();
});

test("the abort hook runs when close aborts a batch", async () => {
  let aborts = 0;
  const slot = createBatchSlot(() => { aborts++; });
  const a = slot.run(stoppable([], "A", 5));
  await Bun.sleep(5);
  await slot.close();
  await a;
  expect(aborts).toBe(1);
});

test("a new batch starts after the bound when the old one never settles", async () => {
  const log: string[] = [];
  const slot = createBatchSlot(undefined, { settleTimeoutMs: 40 });
  void slot.run(() => new Promise<void>(() => {})); // stuck, ignores its signal
  await Bun.sleep(5);
  await slot.run(async () => { log.push("B start"); });
  expect(log).toEqual(["B start"]);
});

test("close gives up on a batch that never settles after the bound", async () => {
  const slot = createBatchSlot(undefined, { settleTimeoutMs: 40 });
  void slot.run(() => new Promise<void>(() => {}));
  await Bun.sleep(5);
  const started = Date.now();
  await slot.close();
  expect(Date.now() - started).toBeLessThan(500);
});

test("idle resolves at once with nothing running, and otherwise only when the last batch has settled", async () => {
  const log: string[] = [];
  const slot = createBatchSlot();
  await slot.idle();
  expect(slot.busy()).toBe(false);
  const a = slot.run(stoppable(log, "A", 20));
  await Bun.sleep(5);
  expect(slot.busy()).toBe(true);
  const idle = slot.idle().then(() => log.push("idle"));
  // A second batch takes over before the first has wound down.
  const b = slot.run(async () => { await Bun.sleep(20); log.push("B done"); });
  await Promise.all([a, b, idle]);
  expect(log.slice(-2)).toEqual(["B done", "idle"]);
  expect(slot.busy()).toBe(false);
});
