/** What the engine says when it refuses or fails a file: core and node. */
export const enEngine = {
  hdrWithoutZscale:
    "This video is HDR, and the built-in ffmpeg has no zscale filter to turn it into normal colour: " +
    "the copies would come out washed out and grey-green. Convert the clip to SDR (normal colour) and try again.",
  noBackgrounds: "Frame mode has no backgrounds to use: the set is empty.",
  durationLimit: "Videos longer than 10 minutes are not processed.",
  stopped: "Stopped.",
  pickAtLeastOneFile: "Choose at least one file.",
  copiesWholeNumber: "Copies per file must be a whole number, 1 or more.",
  copyNotCreated: "The copy was not created.",
  compareFailed: "The copies were written, but they could not be compared with each other: some may be too similar.",
  videoVolumeRange: "Video volume must be from 0 to 100%.",
  frameDelayRange: (max: number): string => `The video delay in the frame must be from 0 to ${max} seconds.`,

  /** `need`, `have` and the like arrive already formatted with their unit. */
  revealMisfit: (delay: string, left: string, total: string): string =>
    `At least ${left} must be left after the ${delay} delay, and the clip lasts ${total}.`,
  bannerMustStartEarlier: (start: string, total: string): string =>
    `The banner must start before the clip ends: it starts at ${start}, and the clip lasts ${total}.`,
  bannerDoesNotFit: (need: string, have: string): string =>
    `The banner does not fit: it needs ${need}, and the clip lasts ${have}.`,

  banner: {
    notAVideo:
      "A banner must be a video: with transparency (.webm) or on a plain green or blue background. " +
      "This file is a picture, so choose a video file.",
    unreadable:
      "Could not open the banner file. Choose another video file (a .webm with transparency or a .mov on a green background).",
    noDuration: "Could not find the length of the banner file. Choose another file.",
    hevcAlpha:
      "This file stores its transparency in HEVC, which the built-in ffmpeg cannot read: the banner would cover the whole video in black. " +
      "Use the green-background version (-green.mov) or a .webm with transparency.",
    hevcLayers:
      "This file stores HEVC in several layers (used for transparency or for the second view of a spatial video), " +
      "and the built-in ffmpeg reads only the first: the banner would not look like the file. " +
      "Use the green-background version (-green.mov) or a .webm with transparency.",
    chooseFile: "Choose a banner file.",
    startNumber: "The banner start time must be a number of seconds, 0 or more.",
    startMax: (max: number): string => `The banner start time must be no later than ${max} seconds.`,
    volumeRange: "The banner volume must be from 0 to 100%.",
    pauseMissing: "It is not set whether to pause the video under the banner.",
  },

  framePack: {
    noCredits: (dir: string): string =>
      `Frame mode needs a set of backgrounds with a CREDITS.json file, and the folder ${dir} has none.`,
    badCredits: (dir: string): string =>
      `CREDITS.json (folder ${dir}) must be a list of entries with a file field: the name of a .jpg without a path.`,
    emptyCredits: (dir: string): string =>
      `Frame mode needs a set of backgrounds, and CREDITS.json (folder ${dir}) lists none.`,
    missingFile: (name: string, dir: string): string => `Frame mode is missing the background ${name} in the folder ${dir}.`,
  },
};
