import { enEngine } from "./en.engine";
import { enHost } from "./en.host";
import { enWindow } from "./en.window";

/**
 * Every text the user can read, in English, grouped by area. `Messages` is its
 * shape and the Russian catalogue is typed by it, so a key missing from `ru`
 * fails the type check. An entry is a string or a function of its values.
 */
export const en = {
  ...enWindow,
  engine: enEngine,
  host: enHost,
};

export type Messages = typeof en;
