import type { enHost } from "./en.host";

/** The Russian of `enHost`. */
export const ruHost: typeof enHost = {
  filters: { media: "Медиа", video: "Видео", images: "Изображения" },

  pathUnreadable: "Не удалось прочитать путь к файлу.",
  fileUnreadable: "Не удалось прочитать файл",
  problems: {
    missing: "Файл не найден",
    denied: "Нет доступа к файлу",
    directory: "Это папка",
    unreadable: "Файл повреждён или это не видео",
    heif: "Формат HEIC не открывается: сохраните как JPEG или PNG",
    "no-media": "Файл повреждён или это не видео",
    "no-video": "В файле нет видео",
    "no-image": "В файле нет картинки",
  },

  previewStopped: "Предпросмотр остановлен.",
  previewOnlyVideo: "Предпросмотр есть только у видео.",

  request: {
    object: (what) => `${what}: ожидался объект.`,
    numberIn: (label, min, max) => `${label}: нужно число от ${min} до ${max}.`,
    yesNo: (label) => `${label}: нужно «да» или «нет».`,
    oneOf: (label, list) => `${label}: допустимо только ${list}.`,
    bannerFields: "Баннер: нужны файл, время появления, громкость и пауза (да или нет).",
    pathEmpty: "Путь к файлу пустой или не текст.",
    noOutDir: "Не выбрана папка для результата.",
    copiesRange: (max) => `Копий с каждого файла: целое число от 1 до ${max}.`,
    tooMany: (total, max) => `Слишком много копий за раз: ${total}, не больше ${max}.`,
    noSettings: "Параметры обработки не заданы.",
    coverPathText: "Первый кадр: путь к картинке должен быть текстом.",
    fields: {
      banner: "Баннер",
      request: "Запрос",
      mirror: "Зеркало",
      strength: "Сила изменений",
      format: "Формат",
      distance: "Расстояние до оригинала",
      identity: "Метаданные",
      edges: "Края",
      capcut: "Метка CapCut",
      uniquify: "Уникализация",
      trendAudio: "Звук тренда",
      frame: "Рамка",
      distortion: "Искажение",
      firstFrame: "Первый кадр",
      axis: "Ось искажения",
      distortionStrength: "Сила искажения",
    },
  },
};
