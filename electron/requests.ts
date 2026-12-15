import { checkBannerOptions } from "../src/node/banner";
import { resolveFrameDelay, resolveIdentityMode, resolveVideoVolume } from "../src/node/mediaRoute";
import { MAX_BATCH_COPIES, MAX_COPIES } from "../src/core/limits";
import { EDGE_MODES, EXPORT_FORMATS, FIRST_FRAME_MODES, IDENTITY_MODES, TILT_AXES } from "../src/core/types";
import type { BannerOptions, MetaOptions, StartOptions } from "../src/core/types";
import type { UniqueStartRequest } from "./ipc";

// What a renderer sends over IPC is whatever it sent: these read each request
// as the untrusted value it is and throw a sentence for the first thing wrong.

/** An own property of an IPC payload, or undefined: a payload naming
 *  `__proto__` must not reach the prototype chain. */
export function field(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value;
}

/** The id the renderer gave its batch, or none: a payload that is not an object
 *  or has no usable id is refused by the parser on its own grounds. */
export function batchIdOf(req: unknown): string | undefined {
  if (typeof req !== "object" || req === null) return undefined;
  const id = field(req, "batchId");
  return typeof id === "string" && id !== "" && id.length <= 100 ? id : undefined;
}

function record(raw: unknown, what: string): object {
  if (typeof raw !== "object" || raw === null) throw new Error(`${what}: ожидался объект.`);
  return raw;
}

function numberIn(raw: unknown, label: string, min: number, max: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max) {
    throw new Error(`${label}: нужно число от ${min} до ${max}.`);
  }
  return raw;
}

function flag(raw: unknown, label: string): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") throw new Error(`${label}: нужно «да» или «нет».`);
  return raw;
}

function oneOf<T extends string>(list: readonly T[], raw: unknown, label: string): T {
  const match = list.find((item) => item === raw);
  if (match === undefined) throw new Error(`${label}: допустимо только ${list.join(", ")}.`);
  return match;
}

function parseBanner(raw: unknown): BannerOptions | null {
  if (raw === undefined || raw === null) return null;
  const source = record(raw, "Баннер");
  const path = field(source, "path");
  const atSec = field(source, "atSec");
  const volume = field(source, "volume");
  const pauseVideo = field(source, "pauseVideo");
  if (typeof path !== "string" || typeof atSec !== "number" || typeof volume !== "number" || typeof pauseVideo !== "boolean") {
    throw new Error("Баннер: нужны файл, время появления, громкость и пауза (да или нет).");
  }
  const banner: BannerOptions = { path, atSec, volume, pauseVideo };
  checkBannerOptions(banner);
  return banner;
}

/**
 * Reads the payload of a main-mode batch as the untrusted value it is, every
 * field of it, the options included. Throws a sentence for the first thing
 * wrong, which the caller reports as an error event.
 */
export function parseUniqueRequest(raw: unknown): Omit<UniqueStartRequest, "batchId"> {
  const source = record(raw, "Запрос");
  const inputs = field(source, "inputs");
  if (!Array.isArray(inputs) || inputs.length === 0) throw new Error("Выберите хотя бы один файл.");
  const paths: string[] = [];
  for (const input of inputs) {
    if (typeof input !== "string" || input === "") throw new Error("Путь к файлу пустой или не текст.");
    paths.push(input);
  }
  const outDir = field(source, "outDir");
  if (typeof outDir !== "string" || outDir === "") throw new Error("Не выбрана папка для результата.");
  const copies = field(source, "copies");
  if (typeof copies !== "number" || !Number.isInteger(copies) || copies < 1 || copies > MAX_COPIES) {
    throw new Error(`Копий с каждого файла: целое число от 1 до ${MAX_COPIES}.`);
  }
  if (paths.length * copies > MAX_BATCH_COPIES) {
    throw new Error(`Слишком много копий за раз: ${paths.length * copies}, не больше ${MAX_BATCH_COPIES}.`);
  }
  const o = field(source, "opts");
  if (typeof o !== "object" || o === null) throw new Error("Параметры обработки не заданы.");

  const get = (key: string) => field(o, key);
  const coverPath = get("coverPath");
  if (coverPath !== undefined && coverPath !== null && typeof coverPath !== "string") {
    throw new Error("Первый кадр: путь к картинке должен быть текстом.");
  }
  const firstFrame = get("firstFrame");
  const videoVolume = get("videoVolume");
  const frameDelaySec = get("frameDelaySec");
  const distortionAxis = get("distortionAxis");
  const distortionStrength = get("distortionStrength");
  const allowMirror = flag(get("allowMirror"), "Зеркало");
  if (allowMirror === undefined) throw new Error("Зеркало: нужно «да» или «нет».");
  const opts: StartOptions = {
    strength: numberIn(get("strength"), "Сила изменений", 0.01, 3),
    exportFormat: oneOf(EXPORT_FORMATS, get("exportFormat"), "Формат"),
    allowMirror,
    targetDistance: numberIn(get("targetDistance"), "Расстояние до оригинала", 0, 256),
    identity: oneOf(IDENTITY_MODES, get("identity"), "Метаданные"),
    edgeMode: oneOf(EDGE_MODES, get("edgeMode"), "Края"),
    capcutMark: flag(get("capcutMark"), "Метка CapCut"),
    uniquify: flag(get("uniquify"), "Уникализация"),
    keepTrendAudio: flag(get("keepTrendAudio"), "Звук тренда"),
    frame: flag(get("frame"), "Рамка"),
    distortion: flag(get("distortion"), "Искажение"),
    banner: parseBanner(get("banner")),
    coverPath: coverPath ?? null,
    ...(firstFrame !== undefined ? { firstFrame: oneOf(FIRST_FRAME_MODES, firstFrame, "Первый кадр") } : {}),
    ...(distortionAxis !== undefined ? { distortionAxis: oneOf(TILT_AXES, distortionAxis, "Ось искажения") } : {}),
    ...(distortionStrength !== undefined ? { distortionStrength: numberIn(distortionStrength, "Сила искажения", 0, 1) } : {}),
  };
  if (videoVolume !== undefined) opts.videoVolume = resolveVideoVolume(videoVolume);
  if (frameDelaySec !== undefined) opts.frameDelaySec = resolveFrameDelay(frameDelaySec);
  return { inputs: paths, opts, copies, outDir };
}


/**
 * Reads the payload of a metadata batch as the untrusted value it is: the
 * renderer is a separate process and an IPC argument is whatever it sent.
 * Throws a sentence for the first thing wrong, which the caller reports.
 */
export function parseMetaRequest(raw: unknown): { inputs: string[]; opts: MetaOptions; outDir: string } {
  if (typeof raw !== "object" || raw === null) throw new Error("Metadata batch: the request is not an object.");
  const inputs = field(raw, "inputs");
  const opts = field(raw, "opts");
  const outDir = field(raw, "outDir");
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error("Metadata batch: pick at least one file.");
  }
  const paths: string[] = [];
  for (const input of inputs) {
    if (typeof input !== "string" || input === "") throw new Error("Metadata batch: a file path is empty.");
    paths.push(input);
  }
  if (typeof outDir !== "string" || outDir === "") throw new Error("Metadata batch: no output folder.");
  if (typeof opts !== "object" || opts === null) throw new Error("Metadata batch: the options are missing.");
  const identity = field(opts, "identity");
  if (typeof identity !== "string") throw new Error("Metadata batch: the metadata mode is missing.");
  const capcutMark = field(opts, "capcutMark");
  if (capcutMark !== undefined && typeof capcutMark !== "boolean") {
    throw new Error("Metadata batch: capcutMark must be true or false.");
  }
  return {
    inputs: paths,
    // Parsed, not trusted: an unknown mode would otherwise ship as `engine`.
    opts: {
      identity: resolveIdentityMode(identity, "engine"),
      capcutMark: capcutMark ?? false,
    },
    outDir,
  };
}
