/** What the desktop host says: dialog filters, why a file is refused, why a request is. */
export const enHost = {
  filters: { media: "Media", video: "Video", images: "Images" },

  pathUnreadable: "Could not read the file path.",
  fileUnreadable: "Could not read the file",
  /** Why a file of the list cannot be used: short, and without the path, which its card shows. */
  problems: {
    missing: "File not found",
    denied: "No permission to read the file",
    directory: "This is a folder",
    unreadable: "The file is damaged or is not a video",
    heif: "HEIC files cannot be opened: save it as JPEG or PNG",
    "no-media": "The file is damaged or is not a video",
    "no-video": "The file has no video",
    "no-image": "The file has no picture",
  },

  previewStopped: "Preview stopped.",
  previewOnlyVideo: "Preview is only available for videos.",

  request: {
    object: (what: string): string => `${what}: an object was expected.`,
    numberIn: (label: string, min: number, max: number): string => `${label}: a number from ${min} to ${max} is needed.`,
    yesNo: (label: string): string => `${label}: must be yes or no.`,
    oneOf: (label: string, list: string): string => `${label}: only ${list} is allowed.`,
    bannerFields: "Banner: the file, the start time, the volume and the pause (yes or no) are needed.",
    pathEmpty: "The file path is empty or not text.",
    noOutDir: "No folder chosen for the result.",
    copiesRange: (max: number): string => `Copies per file: a whole number from 1 to ${max}.`,
    tooMany: (total: number, max: number): string =>
      `Too many copies at once: ${total}, the limit is ${max}.`,
    noSettings: "The processing settings are missing.",
    coverPathText: "First frame: the picture path must be text.",
    fields: {
      banner: "Banner",
      request: "Request",
      mirror: "Mirror",
      strength: "Strength",
      format: "Format",
      distance: "Distance from the original",
      identity: "Metadata",
      edges: "Edges",
      capcut: "CapCut mark",
      uniquify: "Uniquify",
      trendAudio: "Trend sound",
      frame: "Frame",
      distortion: "Distortion",
      firstFrame: "First frame",
      axis: "Distortion axis",
      distortionStrength: "Distortion strength",
    },
  },
};
