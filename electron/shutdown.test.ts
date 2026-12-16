import { expect, test } from "bun:test";
import { createQuitTasks, createWillQuit } from "./shutdown";

const event = () => {
  const e = { prevented: 0, preventDefault() { this.prevented++; } };
  return e;
};

test("the first quit is held back, the work runs, and then the app quits again", async () => {
  const log: string[] = [];
  const handler = createWillQuit({
    tasks: [async () => { await new Promise((r) => setTimeout(r, 10)); log.push("previews closed"); }],
    quit: () => log.push("quit"),
    timeoutMs: 1000,
  });
  const e = event();
  handler(e);
  expect(e.prevented).toBe(1);
  expect(log).toEqual([]);
  await new Promise((r) => setTimeout(r, 40));
  expect(log).toEqual(["previews closed", "quit"]);
});

test("the quit that follows is let through", async () => {
  const handler = createWillQuit({ tasks: [], quit: () => {}, timeoutMs: 1000 });
  handler(event());
  await new Promise((r) => setTimeout(r, 5));
  const second = event();
  handler(second);
  expect(second.prevented).toBe(0);
});

test("a task that fails does not stop the others or the quit", async () => {
  const log: string[] = [];
  const handler = createWillQuit({
    tasks: [async () => { throw new Error("exiftool"); }, async () => { log.push("previews closed"); }],
    quit: () => log.push("quit"),
    timeoutMs: 1000,
  });
  handler(event());
  await new Promise((r) => setTimeout(r, 20));
  expect(log).toEqual(["previews closed", "quit"]);
});

test("a task that never finishes holds the quit no longer than the timeout", async () => {
  const log: string[] = [];
  const handler = createWillQuit({ tasks: [() => new Promise<void>(() => {})], quit: () => log.push("quit"), timeoutMs: 30 });
  handler(event());
  await new Promise((r) => setTimeout(r, 15));
  expect(log).toEqual([]);
  await new Promise((r) => setTimeout(r, 50));
  expect(log).toEqual(["quit"]);
});

test("the batch is closed before exiftool is ended, because a batch uses exiftool", async () => {
  const log: string[] = [];
  const tasks = createQuitTasks({
    previews: { close: async () => { log.push("previews"); } },
    batch: { close: async () => { log.push("batch closing"); await new Promise((r) => setTimeout(r, 20)); log.push("batch closed"); } },
    exiftool: { end: async () => { log.push("exiftool end"); } },
    update: { close: async () => {} },
  });
  await Promise.allSettled(tasks.map((t) => t()));
  expect(log.indexOf("batch closed")).toBeLessThan(log.indexOf("exiftool end"));
});

test("an update that is downloading is stopped by the quit, which waits for its file to be gone", async () => {
  const log: string[] = [];
  const nothing = async () => {};
  const handler = createWillQuit({
    tasks: createQuitTasks({
      previews: { close: nothing }, batch: { close: nothing }, exiftool: { end: nothing },
      update: { close: async () => { await Bun.sleep(10); log.push("download removed"); } },
    }),
    quit: () => log.push("quit"),
    timeoutMs: 1000,
  });
  handler(event());
  await Bun.sleep(40);
  expect(log).toEqual(["download removed", "quit"]);
});
