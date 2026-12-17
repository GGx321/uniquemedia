import { useEffect, useRef } from "react";
import type { Timeline } from "../../core/timeline";
import type { Playback } from "./usePlayback";

/** The first and last moments of a banner are its entrance and its exit, when
 *  there may be nothing to see yet. */
const EDGE_SEC = 1;
/** Play starts this long before the banner, so that its entrance is seen. */
const LEAD_SEC = 0.5;

/**
 * Brings a paused player to the middle of the banner when the banner is picked,
 * resized or moved and is not in full view: otherwise the change shows nothing.
 * That is only a look at it, so Play then runs the banner from its entrance,
 * unless the user has gone to another moment since.
 *
 * `laid` names the banner as it lies now (file, size, place); null while there
 * is none to show. Returns the playback to use in place of the one given.
 */
export function useBannerPeek(pb: Playback, timeline: Timeline, laid: string | null): Playback {
  const seen = useRef<string | null>(null);
  const peeking = useRef(false);
  const held = useRef(false);
  const b = timeline.banner;

  useEffect(() => {
    if (!b) {
      seen.current = null;
      peeking.current = false;
      return;
    }
    // Null under a banner that is still there: a clip is being made, and the
    // same banner coming back is not a change.
    if (laid === null || seen.current === laid) return;
    seen.current = laid;
    if (pb.playing || held.current) return;
    const edge = Math.min(EDGE_SEC, b.durationSec / 4);
    const into = pb.t - b.startSec;
    if (into >= edge && into <= b.durationSec - edge) return;
    peeking.current = true;
    pb.seek(b.startSec + b.durationSec / 2);
  });

  return {
    ...pb,
    toggle: () => {
      if (peeking.current && b) pb.seek(Math.max(0, b.startSec - LEAD_SEC));
      peeking.current = false;
      pb.toggle();
    },
    seek: (sec) => {
      peeking.current = false;
      pb.seek(sec);
    },
    scrub: {
      // The moment under a drag is the one the user is looking at.
      begin: () => {
        held.current = true;
        pb.scrub.begin();
      },
      end: () => {
        held.current = false;
        pb.scrub.end();
      },
    },
  };
}
