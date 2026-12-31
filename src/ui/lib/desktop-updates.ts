import { useEffect, useState } from "react";
import { isElectron } from "@/lib/electron";
import type {
  DesktopUpdateMode,
  DesktopUpdatesBridge,
  DesktopUpdateState,
} from "@/types/desktop-bridge";
import { desktopBridge } from "@/lib/desktop-bridge";

export type { DesktopUpdateMode, DesktopUpdateState };

/** The main process updater, or null in the browser and in store builds. */
export function desktopUpdates(): DesktopUpdatesBridge | null {
  if (!isElectron()) return null;
  return desktopBridge()?.updates ?? null;
}

/** Whether this install has an updater the user can configure. */
export function canConfigureUpdates(
  state: DesktopUpdateState | null,
): state is DesktopUpdateState {
  return !!state && state.kind !== "store" && state.kind !== "disabled";
}

/** Which toast, if any, this state calls for. */
export function updateToastFor(
  state: DesktopUpdateState | null,
): "prompt" | "manual" | "ready" | null {
  if (!state || !state.version || state.mode === "never") return null;
  if (state.status === "downloaded") return "ready";
  if (state.status !== "available") return null;
  if (state.kind === "manual") return "manual";
  if (state.kind === "auto" && state.mode === "prompt") return "prompt";
  return null;
}

/**
 * Whether to show download progress. Only ask first mode: there the user
 * started the download, while automatic mode downloads in the background.
 */
export function showsDownloadProgress(
  state: DesktopUpdateState | null,
): boolean {
  return (
    !!state &&
    state.kind === "auto" &&
    state.mode === "prompt" &&
    state.status === "downloading"
  );
}

export function useDesktopUpdate(): DesktopUpdateState | null {
  const [state, setState] = useState<DesktopUpdateState | null>(null);

  useEffect(() => {
    const bridge = desktopUpdates();
    if (!bridge) return;
    let active = true;
    bridge
      .getState()
      .then((next) => active && next && setState(next))
      .catch(() => {});
    const off = bridge.onState((next) => active && setState(next));
    return () => {
      active = false;
      off();
    };
  }, []);

  return state;
}
