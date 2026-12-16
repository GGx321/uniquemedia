import { useEffect, useState } from "react";
import type { UpdateState } from "../../electron/ipc";
import { api } from "./api";

/** Where the app's own update stands: asked once, because the host may have
 *  found a version before this window listened, then followed. */
export function useUpdate(): UpdateState {
  const [state, setState] = useState<UpdateState>({ kind: "none" });
  useEffect(() => {
    let heard = false; // an event is newer than the answer to the question
    api.onUpdateState((next) => { heard = true; setState(next); });
    api.updateState().then((now) => { if (!heard) setState(now); }, () => {});
  }, []);
  return state;
}
