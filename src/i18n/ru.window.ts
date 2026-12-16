import type { enWindow } from "./en.window";
import { pluralRu } from "./plural";

/** The Russian of `enWindow`; the type makes a missing key a type error. */
export const ruWindow: typeof enWindow = {
  seconds: (n) => `${n} с`,
  decimal: ",",

  language: {
    label: "Язык интерфейса",
  },

  mode: {
    label: "Режим",
    uniq: "Уникализация",
    meta: "Метаданные",
  },

  side: {
    label: "Что показать справа",
    preview: "Превью",
    queue: "Очередь",
    queueCount: (n) => `Очередь · ${n}`,
  },

  queue: {
    heading: "Очередь",
    empty: "Очередь пуста — добавьте файлы и запустите обработку.",
    emptyMeta: "Очередь пуста — добавьте файлы и нажмите «Сменить метаданные».",
  },

  files: {
    dropBold: "Перетащите видео и фото",
    dropRest: "сюда",
    dropSub: "можно сразу несколько · или нажмите",
    label: "Файлы",
    unreadable: "Файл не удалось прочитать.",
    working: "в работе",
    clear: "Очистить",
    reading: "чтение",
    previewTag: "превью",
    previewTagTitle: "Это видео показано в превью",
    remove: (name) => `Убрать ${name}`,
    addMore: "Добавить ещё",
    addMoreSub: "или перетащите",
  },

  copies: {
    label: "Копий с каждого",
    aria: "копий с каждого",
    tooMany: (queueSize, max) =>
      `${queueSize} копий — слишком много за раз, не больше ${max}. Уберите файлы или уменьшите число копий.`,
  },

  format: {
    label: "Формат",
    original: "Оригинал",
    reels: "Reels 9:16",
    feed: "Лента 4:5",
    square: "Квадрат 1:1",
  },

  banner: {
    label: "Баннер",
    choose: "Выбрать баннер",
    hint: "Видео на зелёном фоне или с прозрачностью.",
    remove: "Убрать баннер",
    appearsAfter: "Появится через",
    volume: "Громкость баннера",
    noAudio: "в баннере нет звука",
    pause: "Пауза видео на время баннера",
    pauseHint: "картинка и звук замирают",
    misfit: (n) =>
      `Баннер не поместится в ${n} ${pluralRu(n, "файл", "файла", "файлов")}: ${n === 1 ? "он будет пропущен" : "они будут пропущены"}.`,
  },

  videoVolume: "Громкость видео",

  frame: {
    label: "В рамке",
    delay: "Видео появится через",
    delayHint: "до этого виден только фон, звук уже идёт",
    misfit: (n) =>
      `Видео не успеет появиться в ${n} ${pluralRu(n, "файле", "файлах", "файлах")}: ${n === 1 ? "он будет пропущен" : "они будут пропущены"}.`,
  },

  secondsField: {
    less: (label) => `${label}: меньше`,
    more: (label) => `${label}: больше`,
    unit: "с",
  },

  uniq: {
    label: "Уникализация",
    strength: "Сила изменений",
    mirror: "Зеркальное отражение (отражает текст)",
    mirrorAria: "Зеркальное отражение",
    keepAudio: "Сохранить оригинальный звук",
    off: "Картинка остаётся как есть: применяются только выбранные эффекты и метаданные.",
  },

  run: {
    uniquify: "Уникализировать",
    process: "Обработать",
    changeMetadata: "Сменить метаданные",
    stop: "⏹ Стоп",
  },

  meta: {
    note: "Картинка и звук не меняются — каждый файл рендерится один раз, с новыми метаданными.",
    capcutHint: "только для видео",
  },

  advanced: {
    label: "Дополнительно",
    edges: "Сохранять края кадра",
    edge: { auto: "Авто", fit: "Всегда", crop: "Никогда" },
    capcut: "Метка CapCut",
  },

  identity: {
    label: "Метаданные",
    engine: "Движок",
    iphone: "iPhone",
    clean: "Чисто",
    info: "Что означают режимы",
    tipEngine: "метаданные исходника удалены, но в файле остаётся подпись кодировщика (ffmpeg, x264).",
    tipIphone:
      "файл выглядит снятым на iPhone: контейнер QuickTime, дата съёмки, подписи Apple. Фото дополнительно получает модель, место и объектив. Следов кодировщика нет.",
    tipClean: "никаких метаданных и подписей. Голый файл.",
  },

  firstFrame: {
    label: "Первый кадр",
    off: "Выкл",
    black: "Чёрный",
    photo: "Фото",
    coverAlt: "Фото для первого кадра",
    coverNone: "Фото не выбрано",
    choose: "Выбрать фото",
  },

  distortion: {
    label: "Искажение",
    axis: "Ось наклона",
    h: "Горизонталь",
    v: "Вертикаль",
    both: "Оба",
    strength: "Сила наклона",
  },

  copy: {
    error: "Ошибка",
    unique: "✓ Уникально",
    weak: "⚠ Слабо",
    done: "✓ Готово",
    pending: "В очереди",
    from: (name) => `из ${name}`,
    distanceTitle: "PDQ-дистанция",
    open: "Открыть",
    reveal: "Папка",
    fallbackName: (n) => `Копия ${n}`,
  },

  progress: {
    postPass: "Проверка уникальности между копиями",
  },

  preview: {
    label: "Превью",
    emptyTitle: "Превью появится здесь",
    emptyText: "Добавьте видео, и оно проиграется с вашими настройками.",
    photosTitle: "В списке только фото",
    photosText: "Превью показывает видео; у фото смотреть нечего.",
    failedTitle: "Превью не получилось",
    prepareFailed: "Не удалось подготовить превью.",
    buildFailed: "Не удалось собрать превью.",
    another: "Другой вариант",
    firstOfMany: "Это первое видео. Остальные будут сделаны с теми же настройками.",
    bannerNotShown: (reason) => `Баннер не показан: ${reason}`,
    play: "Воспроизвести",
    pause: "Пауза",
    mute: "Выключить звук превью",
    unmute: "Включить звук превью",
    muted: "Звук превью выключен",
    preparing: "Готовим превью…",
  },

  timeline: {
    background: "Фон",
    video: "Видео",
    banner: "Баннер",
    position: "Позиция в превью",
    positionText: (now, total) => `${now} из ${total}`,
  },
};
