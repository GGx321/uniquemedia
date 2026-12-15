/**
 * "Only the newest answer counts": `begin()` hands out a check that stays true
 * until the next `begin()` or a `cancel()`. A slow answer to an older request
 * finds its check false and is dropped, so it can neither show a clip of a
 * file that has since been replaced nor leave an object URL nobody revokes.
 */
export function createLatest(): { begin: () => () => boolean; cancel: () => void } {
  let current = 0;
  return {
    begin: () => {
      const mine = ++current;
      return () => mine === current;
    },
    cancel: () => {
      current++;
    },
  };
}
