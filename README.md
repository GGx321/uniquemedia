# uniquemedia — video and photo uniquifier (desktop app + CLI)

Renders copies of your videos and photos with FFmpeg so that each copy differs
from its source, and measures the difference with a PDQ-style perceptual hash.
It can also lay a promo banner over the footage, put it in a frame, or change
nothing but the metadata. Everything runs on your computer.

## Requirements
- bun

## Install
    bun install

## Desktop app

    bun run dev      # launches the app with reload

Drop videos and photos, choose the settings, look at the live preview, press
«Уникализировать». Installers for macOS and Windows are built in GitHub Actions
from a `vX.Y.Z` tag.

## CLI
    bun run src/cli.ts <input.mp4|input.jpg> --count 30 --format reels --out out

One input per run. The banner, the frame delay, the volumes and the switch that
turns uniquification off are in the app only.

Flags:
- `--count N` number of copies (default 5)
- `--strength` visual-change multiplier (~0.5..1.5, default 1.0)
- `--format original|reels|feed|square` (default `reels` for a video, `original` for a photo)
- `--out DIR` output directory (default: out). Files there named `copy_N` are replaced
- `--target` minimum PDQ Hamming distance each copy must exceed (0..256, default 38)
- `--keep-audio` keep trend audio (no equalizer)
- `--mirror` allow horizontal flip
- `--edges crop|fit|auto` how a photo, or the cover, carries its shift at the edges (default `auto`)
- `--frame on|off` put every video copy in a frame over a nature background (default `off`)
- `--distort`, `--distort-axis h|v|both`, `--distort-strength 0..1` lean the picture of a video in perspective
- `--identity engine|iphone|clean` what a copy says about itself: `engine` keeps ffmpeg's own signature, `iphone` (default) makes it look like a file from an iPhone, `clean` leaves no metadata at all
- `--capcut-mark` with `--identity iphone`, also write the mark of a CapCut export into a video
- `--no-spoof` alias for `--identity engine`, kept for existing invocations
- `--first-frame off|black|photo` what every video copy opens on: `off` (default) leaves the footage, `black` paints one pure black frame, `photo` puts the `--cover` image there, run through the photo recipe with each copy's own seed and fitted to the video. Ignored for a still
- `--cover <image>` the still to put on the first frame with `--first-frame photo`
- `--black-first-frame` alias for `--first-frame black`, kept for existing invocations
- `--seed` base seed for reproducible batches

## Test
    bun test src electron
    bunx tsc --noEmit -p tsconfig.json

## 🎬 Что приложение делает с видео

В приложение добавляют сразу несколько файлов. По умолчанию из каждого выходит
одна копия, поле «Копий с каждого» даёт больше. Файл с ошибкой не останавливает
остальные, готовые файлы ничего не перезаписывают. Имя готового файла — случайный
ключ вроде `fskjweoVCSDOhfwe.mp4`: по нему не видно, откуда взят исходник.

### Уникализация
Каждой копии достаётся свой случайный набор изменений. После рендера считается
перцептивный хэш **PDQ**: если отличие от исходника меньше порога, копия
рендерится заново с более сильными изменениями, до трёх попыток. Копии одного
файла сравниваются и между собой. Уникализацию можно выключить: тогда картинка и
скорость остаются как есть, а выбранные эффекты и метаданные применяются.

Значения для **силы изменений 100%**:
- **Цвет** — контраст до +6%, насыщенность до +8%. Яркость и оттенок не меняются
- **Геометрия** — увеличение 5–8% с обрезкой, поворот до ±0,05°, едва заметные
  перспектива и искажение линзы. Зеркало только по желанию: оно отражает текст
- **Зерно** — сила 0–14
- **Скорость** — видео делится на 3–5 отрезков, каждый идёт со скоростью
  0,95–1,05×. Звук меняется вместе с картинкой, высота тона сохраняется
- **Звук** — лёгкий эквалайзер на 3 кГц, до ±2,5 дБ. Его отключает «Сохранить
  оригинальный звук»

### Эффекты
- **Баннер** — видео на зелёном или синем фоне либо с прозрачностью (`.webm`).
  Появляется на заданной секунде готового ролика; видео под ним можно поставить на
  паузу вместе со звуком. Громкость видео и баннера настраивается отдельно. Ролик,
  в который баннер не помещается, пропускается с предупреждением
- **В рамке** — видео поверх случайного фона с природой. Может появиться не сразу:
  видео и звук идут с первой секунды, но первые N секунд виден только фон, потом
  картинка плавно проявляется. Ролик не становится длиннее; если после задержки
  не остаётся хотя бы секунды видео, файл пропускается с предупреждением
- **Первый кадр** — чёрный или выбранное фото
- **Искажение** — заметный наклон картинки по выбранной оси

Живое превью показывает первое видео списка с текущими настройками.

### Метаданные
- **iPhone** — контейнер QuickTime, подписи Apple, своя дата съёмки у каждой копии.
  Фото дополнительно получает модель, место и объектив
- **Чисто** — никаких метаданных и подписей
- **Движок** — данные исходника удалены, остаётся подпись кодировщика

Отдельный режим «Метаданные» меняет только их, по одному файлу на исходник.

### Формат файла
- **Видео** — H.264, yuv420p, постоянная частота кадров: 24, 25 или 30, а без
  уникализации как в исходнике. Битрейт до 4000 кбит/с, файл до 50 МБ, HDR
  переводится в обычный цвет
- **Звук** — AAC 160–224 кбит/с
- **Размер кадра** — оригинал, 1080×1920, 1080×1350 или 1080×1080
- **Ограничение** — видео до 10 минут

## Notes
This transforms your own content; mass-posting may violate Instagram ToS — risk
is on the user. "Uniqueness" is measured, not guaranteed against a black box.
