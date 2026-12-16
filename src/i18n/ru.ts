import type { Messages } from "./en";
import { ruEngine } from "./ru.engine";
import { ruHost } from "./ru.host";
import { ruWindow } from "./ru.window";

/** The Russian catalogue. The only place outside comments where Cyrillic lives. */
export const ru: Messages = {
  ...ruWindow,
  engine: ruEngine,
  host: ruHost,
};
