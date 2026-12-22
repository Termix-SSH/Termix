import { useSyncExternalStore } from "react";
import { ShareAndroidIcon } from "@/components/icons";
import i18n from "@/i18n/i18n";
import { runVisibleInterval } from "@/lib/visible-interval";
import {
  SHARE_PROTOCOLS,
  type ActiveShare,
  type ShareProtocol,
} from "@/types/session-sharing/api";
import { getSharingSettings, listShares, sharingOrigin } from "./sharing-api";

/** A live session someone could share. */
export interface ShareTarget {
  hostId: number;
  sessionId: string;
  protocol: string;
  tabInstanceId?: string;
  origin?: "local" | "remote";
}

interface SharingState {
  /** The feature runs and this person may use it. */
  allowed: boolean;
  /** The server said sharing is on. */
  ready: boolean;
  /** Where guests open links, when it is not the address in use. */
  publicUrl: string | null;
  shares: ActiveShare[];
  /** The session whose dialog is open. */
  dialogFor: string | null;
}

const WATCH_MS = 5000;
const OFF: SharingState = {
  allowed: false,
  ready: false,
  publicUrl: null,
  shares: [],
  dialogFor: null,
};

let state = OFF;
let loading: Promise<void> | null = null;
let stopWatching: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<SharingState>): void {
  state = { ...state, ...next };
  // Someone can only be watching while there is a share.
  if (state.shares.length > 0) {
    stopWatching ??= runVisibleInterval(() => void refreshShares(), WATCH_MS);
  } else {
    stopWatching?.();
    stopWatching = null;
  }
  for (const listener of listeners) listener();
}

export function allowSharing(allowed: boolean): void {
  loading = null;
  set({ ...OFF, allowed });
}

export async function refreshShares(): Promise<void> {
  try {
    set({ shares: await listShares() });
  } catch {
    // The next look may work.
  }
}

/** Called by each session that could be shared; asks the server once. */
export function loadSharing(): Promise<void> {
  if (!state.allowed) return Promise.resolve();
  loading ??= getSharingSettings()
    .then(async ({ enabled, url }) => {
      set({ ready: enabled, publicUrl: url });
      if (enabled) await refreshShares();
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

export function useSharing(): SharingState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export const closeShareDialog = () => set({ dialogFor: null });
export const openShareDialog = (sessionId: string) =>
  set({ dialogFor: sessionId });

export function canShare(
  target: ShareTarget | null | undefined,
  host: object | null | undefined,
): target is ShareTarget & { protocol: ShareProtocol } {
  const settings = (
    host as { pluginSettings?: Record<string, Record<string, unknown>> } | null
  )?.pluginSettings?.["session-sharing"];
  return (
    state.ready &&
    !!target &&
    target.hostId > 0 &&
    (target.origin ?? "local") === sharingOrigin() &&
    (SHARE_PROTOCOLS as readonly string[]).includes(target.protocol) &&
    settings?.allowSessionSharing !== false
  );
}

/** The Share item for a session's tools and menu, or null when it can't be. */
export function shareAction(
  target: ShareTarget | null | undefined,
  host: object | null | undefined,
) {
  if (!canShare(target, host)) return null;
  return {
    icon: ShareAndroidIcon,
    label: i18n.t("features.session-sharing.share"),
    run: () => openShareDialog(target.sessionId),
  };
}
