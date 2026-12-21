import { useEffect, useState } from "react";
import { isElectron } from "@/lib/electron";

export type DesktopUpdateMode = "automatic" | "prompt" | "never";

export type DesktopInstallKind = "auto" | "manual" | "store" | "disabled";

export type DesktopUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "up-to-date"
  | "error";

export interface DesktopUpdateState {
  kind: DesktopInstallKind;
  mode: DesktopUpdateMode;
  currentVersion: string;
  status: DesktopUpdateStatus;
  version: string | null;
  releaseUrl: string | null;
  progress: number | null;
  /** Bytes so far, the file size and the speed. Older desktop builds leave them out. */
  transferred?: number | null;
  total?: number | null;
  bytesPerSecond?: number | null;
  error: string | null;
}

interface DesktopUpdatesBridge {
  getState: () => Promise<DesktopUpdateState | null>;
  check: () => Promise<DesktopUpdateState | null>;
  download: () => Promise<DesktopUpdateState | null>;
  install: () => Promise<boolean>;
  setMode: (mode: DesktopUpdateMode) => Promise<DesktopUpdateState | null>;
  onState: (callback: (state: DesktopUpdateState) => void) => () => void;
}

type UpdatesWindow = Window &
  typeof globalThis & {
    electronAPI?: { updates?: DesktopUpdatesBridge };
  };

/** The main process updater, or null in the browser and on older builds. */
export function desktopUpdates(): DesktopUpdatesBridge | null {
  if (!isElectron()) return null;
  return (window as UpdatesWindow).electronAPI?.updates ?? null;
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

/** 1536 reads as 1.5 KB. */
export function formatUpdateBytes(bytes: number): string {
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function isBytes(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Percent, size and speed of a running download, for display. */
export function downloadProgressParts(state: DesktopUpdateState): {
  percent: number;
  size: { done: string; total: string } | null;
  speed: string | null;
} {
  const raw = state.progress ?? 0;
  const percent = Math.min(100, Math.max(0, Math.round(raw)));
  const size =
    isBytes(state.transferred) && isBytes(state.total) && state.total > 0
      ? {
          done: formatUpdateBytes(state.transferred),
          total: formatUpdateBytes(state.total),
        }
      : null;
  const speed =
    isBytes(state.bytesPerSecond) && state.bytesPerSecond > 0 && percent < 100
      ? formatUpdateBytes(state.bytesPerSecond)
      : null;
  return { percent, size, speed };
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
