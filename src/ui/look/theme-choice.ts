import { useSyncExternalStore } from "react";
import {
  getLook,
  saveDefaultTheme,
  saveUserTheme,
  type LookResponse,
} from "@/api/look-api";

/** The theme a fresh install starts in when nothing else says otherwise. */
export const FALLBACK_THEME = "dark";

interface LookState {
  /** The server answered, or failed to; the theme is decided either way. */
  loaded: boolean;
  response: LookResponse | null;
}

let state: LookState = { loaded: false, response: null };
let request: Promise<LookResponse | null> | null = null;
const listeners = new Set<() => void>();

function setState(next: LookState) {
  state = next;
  for (const listener of listeners) listener();
}

/**
 * Bumped by each loadLook fetch, each applied background refresh, each save
 * once a look was loaded, and logout. A fetch reply is written only if
 * nothing has bumped it since the fetch started, so an older reply, one that
 * lands after logout or one from before a save can't replace the choice.
 */
let version = 0;

/** Fetches the theme choice once per session. Never rejects. */
export function loadLook(): Promise<LookResponse | null> {
  if (request) return request;
  const started = ++version;
  request = getLook()
    .then((response) => {
      if (version === started) setState({ loaded: true, response });
      return response;
    })
    .catch(() => {
      if (version === started) setState({ loaded: true, response: null });
      return null;
    });
  return request;
}

/**
 * Fetches again in the background, e.g. once the desktop app's local server
 * is up. Keeps the current choice when the fetch fails or the choice changed
 * meanwhile; true when the reply was applied.
 */
export async function refreshLook(): Promise<boolean> {
  const started = version;
  let response: LookResponse;
  try {
    response = await getLook();
  } catch {
    return false;
  }
  if (version !== started) return false;
  version += 1;
  request = Promise.resolve(response);
  setState({ loaded: true, response });
  return true;
}

/** On logout: the next user has their own theme. */
export function resetLook(): void {
  request = null;
  version += 1;
  setState({ loaded: false, response: null });
}

export function getLookState(): LookState {
  return state;
}

function subscribeLook(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLookState(): LookState {
  return useSyncExternalStore(subscribeLook, getLookState, getLookState);
}

function patchResponse(patch: Partial<LookResponse>) {
  // A fetch that started before this save has the old choice. Before the
  // first answer has loaded, its fetch must still land.
  if (state.loaded) version += 1;
  if (!state.response) return;
  setState({ ...state, response: { ...state.response, ...patch } });
}

/** The user's own theme; null goes back to the default. */
export async function chooseThemeForAccount(
  themeId: string | null,
): Promise<void> {
  await saveUserTheme(themeId);
  patchResponse({ themeId });
}

/** Admin only: the theme everyone sees until they choose their own. */
export async function chooseDefaultTheme(theme: string | null): Promise<void> {
  const saved = await saveDefaultTheme(theme);
  patchResponse({ defaults: saved });
}

/**
 * The theme to show: the user's choice, else the one this browser kept
 * (the per-device setting, so existing users see no change), else the admin
 * default.
 */
export function resolveThemeId(
  look: LookResponse | null,
  localTheme: string | null,
): string {
  return look?.themeId ?? localTheme ?? look?.defaults.theme ?? FALLBACK_THEME;
}
