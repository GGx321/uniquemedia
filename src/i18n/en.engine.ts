/** What the engine says when it refuses or fails a file: core and node. */
export const enEngine = {
  hdrWithoutZscale:
    "This video is HDR, and the built-in ffmpeg has no zscale filter to turn it into normal colour: " +
    "the copies would come out washed out and grey-green. Convert the clip to SDR (normal colour) and try again.",
  noBackgrounds: "“In a frame” has no backgrounds to use: the set is empty.",
  durationLimit: "The video is too long: the limit is 10 minutes.",
  stopped: "Stopped.",
  pickAtLeastOneFile: "Choose at least one file.",
  copiesWholeNumber: "Copies per file must be a whole number, 1 or more.",
  copyNotCreated: "The copy was not created.",
  compareFailed: "The copies were written, but they could not be compared with each other: some may be too similar.",
  videoVolumeRange: "Video volume must be from 0 to 100%.",
  frameDelayRange: (max: number): string => `The video delay in the frame must be from 0 to ${max} seconds.`,

  /** `need`, `have` and the like arrive already formatted with their unit. */
  revealMisfit: (delay: string, left: string, total: string): string =>
    `At least ${left} must be left after the ${delay} delay, but the video is only ${total} long.`,
  bannerMustStartEarlier: (start: string, total: string): string =>
    `The banner must start before the video ends: it starts at ${start}, but the video is only ${total} long.`,
  bannerDoesNotFit: (need: string, have: string): string =>
    `The banner does not fit: it needs ${need}, but the video is only ${have} long.`,
  textDoesNotFit: (at: string, have: string): string =>
    `The text appears at ${at}, but the video is only ${have} long.`,

  banner: {
    notAVideo:
      "A banner must be a video: with transparency (.webm) or on a plain green or blue background. " +
      "This file is a picture, so choose a video file.",
    unreadable:
      "Could not open the banner file. Choose another video file (a .webm with transparency or a .mov on a green background).",
    noDuration: "Could not tell how long the banner is. Choose another file.",
    hevcAlpha:
      "This file stores its transparency in HEVC, which the built-in ffmpeg cannot read: the banner would cover the whole video in black. " +
      "Use the green-background version (-green.mov) or a .webm with transparency.",
    hevcLayers:
      "This file stores HEVC in several layers (used for transparency or for the second view of a spatial video), " +
      "and the built-in ffmpeg reads only the first: the banner would not look like the file. " +
      "Use the green-background version (-green.mov) or a .webm with transparency.",
    chooseFile: "Choose a banner file.",
    startNumber: "The banner start time must be a number of seconds, 0 or more.",
    startMax: (max: number): string => `The banner must start within the first ${max} seconds.`,
    volumeRange: "The banner volume must be from 0 to 100%.",
    pauseMissing: "The banner's pause setting is missing.",
    sizeRange: (min: number, max: number): string =>
      `The banner size must be a number from ${Math.round(min * 100)}% to ${Math.round(max * 100)}%.`,
    positionRange: "The banner position must be two numbers, each from 0 to 1 (a share of the frame).",
  },

  /** Why a file cannot be the first frame: `name` is the file's, `reason` one of `host.problems`. */
  cover: {
    cannotUse: (name: string, reason: string): string => `${name} cannot be the first frame. ${reason}.`,
    notAPicture: (name: string): string => `The first frame needs a photo, but ${name} is a video.`,
  },

  framePack: {
    noCredits: (dir: string): string =>
      `“In a frame” needs a set of backgrounds with a CREDITS.json file, but the folder ${dir} has none.`,
    badCredits: (dir: string): string =>
      `CREDITS.json (folder ${dir}) must be a list of entries with a file field: the name of a .jpg without a path.`,
    emptyCredits: (dir: string): string =>
      `“In a frame” needs a set of backgrounds, but CREDITS.json (folder ${dir}) lists none.`,
    missingFile: (name: string, dir: string): string => `“In a frame” is missing the background ${name} in the folder ${dir}.`,
  },
};
