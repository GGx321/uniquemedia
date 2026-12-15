/**
 * Runs `task` for every index in `0..count-1`, at most `width` at a time, each
 * index once and in order of start. A task that throws rejects the whole pool,
 * so a task that must not stop its neighbours catches for itself.
 */
export async function runPool(count: number, width: number, task: (index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next++; i < count; i = next++) await task(i);
  };
  await Promise.all(Array.from({ length: Math.max(0, Math.min(Math.max(1, width), count)) }, worker));
}
