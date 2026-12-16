import { MAX_INPUT_VIDEO_SEC } from "./util";

/**
 * Limits the form and the host both hold: the field stops where the host would
 * refuse, so nothing is accepted on screen and turned away after the folder
 * has been chosen.
 */

/** Longest wait before the footage in frame mode. */
export const MAX_FRAME_DELAY_SEC = 60;

/** Copies of one file; more than this is a typo, not a plan. */
export const MAX_COPIES = 1000;

/** Files times copies in one batch; a queue past this is cards nobody scrolls. */
export const MAX_BATCH_COPIES = 2000;

/** Latest start of a banner: the longest accepted video. The delay runs under
 *  the footage and adds nothing to the copy's length. */
export const MAX_BANNER_START_SEC = MAX_INPUT_VIDEO_SEC;

/** Smallest and largest banner size, against the banner fitted inside the
 *  frame. The card is also kept inside the frame, so the upper limit is often
 *  reached earlier (see `maxBannerSize`). */
export const MIN_BANNER_SIZE = 0.2;
export const MAX_BANNER_SIZE = 3;
