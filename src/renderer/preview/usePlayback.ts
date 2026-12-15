import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { stateAt, type Timeline, type TimelineState } from "../../core/timeline";
import { MAX_STALL_SEC, advance, isStalled, planSync, type MediaWant } from "./previewClock";

export interface PlaybackInput {
  timeline: Timeline;
  /** Where the clock stops; at least the timeline's own length. */
  endSec: number;
  /** False pauses everything and releases the sound. */
  active: boolean;
  /** False while a clip is still being prepared: nothing can run yet. */
  ready: boolean;
  main: RefObject<HTMLVideoElement | null>;
  banner: RefObject<HTMLVideoElement | null>;
  mainVolume: number;
  bannerVolume: number;
  muted: boolean;
}

export interface Playback {
  t: number;
  playing: boolean;
  toggle: () => void;
  seek: (sec: number) => void;
  /** Scrubbing holds the clock; `end` goes on if it was running. */
  scrub: { begin: () => void; end: () => void };
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** What each element should be doing at the clock's moment. */
function wants(st: TimelineState, playing: boolean): { main: MediaWant; banner: MediaWant } {
  return {
    main: { sec: st.mainSec ?? 0, running: playing && st.mainRunning },
    banner: { sec: st.bannerSec ?? 0, running: playing && st.bannerSec !== null },
  };
}

function drive(el: HTMLVideoElement, want: MediaWant, playing: boolean): void {
  const step = planSync(want, playing, el);
  if (step.seekTo !== null) el.currentTime = step.seekTo;
  if (step.action === "pause") el.pause();
  // A refused play (no gesture yet, the clip not decodable) is not an error
  // of the player: the clock waits on it like on any stall.
  else if (step.action === "play") void el.play().catch(() => undefined);
}

/**
 * The virtual clock and the two video elements that follow it. The clock is
 * what is true: each frame it advances by the real time passed, unless an
 * element that should be running has nothing to show (then it waits), and the
 * elements are started, paused and seeked to what `stateAt` says. Effects clean
 * up fully, so StrictMode's double run and an unmount leave no loop or sound.
 */
export function usePlayback(input: PlaybackInput): Playback {
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const tRef = useRef(0);
  const live = useRef(input);
  useLayoutEffect(() => {
    live.current = input;
  });
  const resume = useRef(false);

  const seek = useCallback((sec: number) => {
    const next = Math.min(live.current.endSec, Math.max(0, sec));
    tRef.current = next;
    setT(next);
  }, []);

  const toggle = useCallback(() => {
    const cur = live.current;
    if (playing) {
      setPlaying(false);
      return;
    }
    if (!cur.active || !cur.ready) return;
    if (tRef.current >= cur.endSec - 1e-3) seek(0);
    setPlaying(true);
  }, [playing, seek]);

  // A shorter timeline (a setting changed) must not leave the clock past its end.
  useEffect(() => {
    if (tRef.current > input.endSec) seek(input.endSec);
  }, [input.endSec, seek]);

  useEffect(() => {
    if (!input.active || !input.ready) setPlaying(false);
  }, [input.active, input.ready]);

  // A hidden or minimised window stops requestAnimationFrame, so the clock
  // halts while the footage's own sound would play on. Coming back does not
  // start it again: the user pressed pause by leaving.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let stalledSec = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const cur = live.current;
      const w = wants(stateAt(cur.timeline, tRef.current), true);
      const stalled =
        (cur.main.current !== null && isStalled(w.main, true, cur.main.current)) ||
        (cur.banner.current !== null && isStalled(w.banner, true, cur.banner.current));
      stalledSec = stalled ? stalledSec + dt : 0;
      if (!stalled || stalledSec > MAX_STALL_SEC) {
        const step = advance(tRef.current, dt, cur.endSec);
        tRef.current = step.t;
        setT(step.t);
        if (step.ended) {
          setPlaying(false);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // Every render: bring the elements to the clock. Idempotent, and it is what
  // makes a scrub, a volume change or a setting change show at once.
  useEffect(() => {
    const w = wants(stateAt(input.timeline, tRef.current), playing);
    const pairs = [
      [input.main.current, w.main, input.mainVolume],
      [input.banner.current, w.banner, input.bannerVolume],
    ] as const;
    for (const [el, want, volume] of pairs) {
      if (!el) continue;
      el.volume = clamp01(volume);
      el.muted = input.muted;
      drive(el, want, playing);
    }
  });

  useEffect(() => {
    const main = input.main;
    const banner = input.banner;
    return () => {
      main.current?.pause();
      banner.current?.pause();
    };
  }, [input.main, input.banner]);

  const scrub = {
    begin: () => {
      resume.current = playing;
      setPlaying(false);
    },
    end: () => {
      if (resume.current && tRef.current < live.current.endSec) setPlaying(true);
      resume.current = false;
    },
  };
  return { t, playing, toggle, seek, scrub };
}
