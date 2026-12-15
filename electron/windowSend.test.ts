import { expect, test } from "bun:test";
import { createWindowSend, type SendTarget } from "./windowSend";

function fakeWindow(state: { destroyed: boolean; contentsDestroyed: boolean }, sent: string[]): SendTarget {
  return {
    isDestroyed: () => state.destroyed,
    webContents: {
      isDestroyed: () => state.contentsDestroyed,
      // What Electron does with a destroyed object.
      send: (channel) => {
        if (state.destroyed || state.contentsDestroyed) throw new TypeError("Object has been destroyed");
        sent.push(channel);
      },
    },
  };
}

test("sends to a live window", () => {
  const sent: string[] = [];
  const send = createWindowSend(() => fakeWindow({ destroyed: false, contentsDestroyed: false }, sent));
  send("evt", {});
  expect(sent).toEqual(["evt"]);
});

test("drops the event when there is no window", () => {
  expect(() => createWindowSend(() => null)("evt", {})).not.toThrow();
});

test("drops the event when the window is destroyed", () => {
  const sent: string[] = [];
  const send = createWindowSend(() => fakeWindow({ destroyed: true, contentsDestroyed: true }, sent));
  expect(() => send("evt", {})).not.toThrow();
  expect(sent).toEqual([]);
});

test("drops the event when only its web contents is destroyed", () => {
  const send = createWindowSend(() => fakeWindow({ destroyed: false, contentsDestroyed: true }, []));
  expect(() => send("evt", {})).not.toThrow();
});
