import { pluralEn } from "./plural";

/** What the window says: labels, hints, aria-labels, empty states, alerts. */
export const enWindow = {
  /** A number of seconds with its unit; `n` is already formatted. */
  seconds: (n: string): string => `${n} s`,
  /** The decimal separator of numbers shown to the user. */
  decimal: ".",

  language: {
    label: "Interface language",
  },

  /** The strip about a newer version of the app. */
  update: {
    label: "App update",
    available: (version: string): string => `Version ${version} is available`,
    waiting: "Waits for the queue to finish. The app will have to restart then.",
    downloading: (percent: number): string => `Downloading… ${percent}%. The app will have to restart then.`,
    ready: (version: string): string => `Version ${version} is ready. The restart clears the file list and the settings.`,
    installing: "Installing…",
    manual: "Quit the app, then drag the new one from the opened window into Applications.",
    problems: {
      network: "The update did not download. Check the connection and try again.",
      damaged: "The downloaded file is damaged. Try again or get it from the site.",
      space: "Not enough disk space. Free about 1 GB and try again.",
      system: "The new version needs a newer macOS. Update the system first.",
      install: "The update did not install. Try again or get it from the site.",
    },
    install: "Update",
    later: "Later",
    restart: "Restart now",
    retry: "Try again",
    openAgain: "Open again",
    site: "Open the site",
  },

  mode: {
    label: "Mode",
    uniq: "Uniquify",
    meta: "Metadata",
  },

  side: {
    label: "What to show on the right",
    preview: "Preview",
    queue: "Queue",
    queueCount: (n: number): string => `Queue · ${n}`,
  },

  queue: {
    heading: "Queue",
    empty: "The queue is empty. Add files to start.",
    emptyMeta: "The queue is empty. Add files and press Change metadata.",
  },

  files: {
    dropBold: "Drop videos and photos",
    dropRest: "here",
    dropSub: "several at once · or click",
    label: "Files",
    unreadable: "Could not read the file",
    working: "processing",
    clear: "Clear",
    reading: "reading",
    previewTag: "preview",
    previewTagTitle: "This video is shown in the preview",
    remove: (name: string): string => `Remove ${name}`,
    addMore: "Add more",
    addMoreSub: "or drop them here",
  },

  copies: {
    label: "Copies per file",
    aria: "copies per file",
    tooMany: (queueSize: number, max: number): string =>
      `${queueSize} copies is too many for one run; the limit is ${max}. Remove some files or make fewer copies.`,
  },

  format: {
    label: "Format",
    original: "Original",
    reels: "Reels 9:16",
    feed: "Feed 4:5",
    square: "Square 1:1",
  },

  banner: {
    label: "Banner",
    choose: "Choose banner",
    hint: "A video on a green background or with transparency.",
    remove: "Remove banner",
    appearsAfter: "Appears after",
    size: "Banner size",
    reset: "Reset size and place",
    volume: "Banner volume",
    noAudio: "the banner has no sound",
    pause: "Pause video during the banner",
    pauseHint: "picture and sound freeze",
    misfit: (n: number): string =>
      `${n} ${pluralEn(n, "file", "files")} will be skipped: the banner does not fit.`,
  },

  videoVolume: "Video volume",

  text: {
    label: "Text",
    add: "Add text",
    addAnother: "Add another text",
    empty: "Empty text",
    placeholder: "Type the text",
    textAria: "Text",
    remove: "Remove text",
    font: "Font",
    colour: "Colour",
    colourOwn: "Choose your own colour",
    colours: {
      white: "White",
      black: "Black",
      red: "Red",
      orange: "Orange",
      yellow: "Yellow",
      green: "Green",
      sky: "Sky blue",
      blue: "Blue",
      violet: "Violet",
      pink: "Pink",
    },
    backing: "Backing",
    backings: { none: "None", outline: "Outline", plate: "Plate" },
    size: "Text size",
    wholeVideo: "Whole video",
    from: "From",
    to: "To",
    misfit: (n: number): string =>
      `${n} ${pluralEn(n, "file", "files")} will be skipped: the text starts after the video ends.`,
    tooBig: "A text is too big to be drawn. Make it shorter or smaller.",
    notDrawn: "A text could not be drawn. Try again.",
  },

  frame: {
    label: "In a frame",
    background: "Background",
    backdrops: { nature: "Nature", firstFrame: "Blurred first frame", video: "Blurred video" },
    delay: "Video appears after",
    delayHint: "background only until then, sound plays",
    misfit: (n: number): string =>
      `${n} ${pluralEn(n, "file", "files")} will be skipped: too short for this delay.`,
  },

  secondsField: {
    less: (label: string): string => `${label}: decrease`,
    more: (label: string): string => `${label}: increase`,
    unit: "s",
  },

  uniq: {
    label: "Uniquify",
    strength: "Strength",
    mirror: "Mirror image (flips text)",
    mirrorAria: "Mirror image",
    keepAudio: "Keep the original sound",
    off: "The picture stays as it is: only the chosen effects and metadata apply.",
  },

  run: {
    uniquify: "Uniquify",
    process: "Process",
    changeMetadata: "Change metadata",
    stop: "⏹ Stop",
  },

  meta: {
    note: "Picture and sound stay the same: each file is rendered once, with new metadata.",
    capcutHint: "video only",
  },

  advanced: {
    label: "Advanced",
    edges: "Keep frame edges",
    edge: { auto: "Auto", fit: "Always", crop: "Never" },
    capcut: "CapCut mark",
  },

  identity: {
    label: "Metadata",
    iphone: "iPhone",
    clean: "Clean",
    info: "What the modes mean",
    tipIphone:
      "the file looks like it was shot on an iPhone: QuickTime container, capture date, Apple signatures. A photo also gets a model, a location and a lens. No traces of the encoder.",
    tipClean: "no metadata and no signatures at all. A bare file.",
  },

  firstFrame: {
    label: "First frame",
    off: "Off",
    black: "Black",
    photo: "Photo",
    coverAlt: "Photo for the first frame",
    coverNone: "No photo chosen",
    choose: "Choose photo",
  },

  distortion: {
    label: "Distortion",
    axis: "Tilt axis",
    h: "Horizontal",
    v: "Vertical",
    both: "Both",
    strength: "Tilt strength",
  },

  copy: {
    error: "Error",
    unique: "✓ Unique",
    weak: "⚠ Too similar",
    done: "✓ Done",
    pending: "Queued",
    from: (name: string): string => `from ${name}`,
    distanceTitle: "PDQ distance",
    open: "Open",
    reveal: "Show in folder",
    fallbackName: (n: number): string => `Copy ${n}`,
  },

  progress: {
    postPass: "Checking that the copies differ from each other",
  },

  preview: {
    label: "Preview",
    emptyTitle: "The preview will appear here",
    emptyText: "Add a video to see it with your settings.",
    photosTitle: "Only photos in the list",
    photosText: "Only videos can be previewed.",
    failedTitle: "Preview failed",
    prepareFailed: "Could not prepare the preview.",
    buildFailed: "Could not build the preview.",
    another: "Another variant",
    firstOfMany: "This is the first video. The others get the same settings.",
    bannerNotShown: (reason: string): string => `The banner is not shown: ${reason}`,
    bannerCard: "Banner. Drag to move, arrow keys to nudge, plus and minus to resize.",
    textCard: "Text. Drag to move, arrow keys to nudge, plus and minus to resize, Delete to remove.",
    play: "Play",
    pause: "Pause",
    mute: "Mute the preview sound",
    unmute: "Unmute the preview sound",
    muted: "The preview sound is off",
    preparing: "Preparing the preview…",
  },

  timeline: {
    background: "Background",
    video: "Video",
    banner: "Banner",
    text: "Text",
    position: "Position in the preview",
    positionText: (now: string, total: string): string => `${now} of ${total}`,
  },
};
