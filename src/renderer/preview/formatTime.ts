import { m } from "../../i18n";

/** `m:ss,d` (`m:ss.d` in English): the clock's face; mono digits keep it from jumping. */
export function clockTime(sec: number): string {
  const tenths = Math.max(0, Math.round(sec * 10));
  const mins = Math.floor(tenths / 600);
  const s = Math.floor((tenths % 600) / 10);
  return `${mins}:${String(s).padStart(2, "0")}${m().decimal}${tenths % 10}`;
}

const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

/** The ruler's step: about eight ticks, at a round number of seconds. */
function rulerStep(axisSec: number): number {
  return STEPS.find((s) => s >= axisSec / 8) ?? STEPS[STEPS.length - 1];
}

/** Ruler ticks: about eight, at a round step. */
export function rulerTicks(axisSec: number): number[] {
  if (!(axisSec > 0)) return [];
  const step = rulerStep(axisSec);
  const out: number[] = [];
  for (let t = 0; t <= axisSec + 1e-6; t += step) out.push(t);
  return out;
}

/** Ruler ticks with their labels: whole seconds as `m:ss`, and tenths as
 *  `m:ss,d` while the step is under a second, or neighbours would read alike. */
export function rulerLabels(axisSec: number): Array<{ sec: number; text: string }> {
  const tenths = rulerStep(axisSec) < 1;
  return rulerTicks(axisSec).map((sec) => {
    if (tenths) return { sec, text: clockTime(sec) };
    const s = Math.round(sec);
    return { sec, text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` };
  });
}
