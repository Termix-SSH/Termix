import type { PluginApiClient } from "@/app-api";

export interface DesktopAccount {
  id: string;
  active: boolean;
  linked: boolean;
  serverUrl: string | null;
  serverName: string | null;
  username: string;
  status: string | null;
}

export const isDesktop = () =>
  typeof window !== "undefined" &&
  Boolean((window as { electronAPI?: unknown }).electronAPI);

/** The app starts again as whoever is now active. A token replaces the old one. */
export function reloadApp(token?: string): void {
  try {
    if (token) localStorage.setItem("jwt", token);
    else localStorage.removeItem("jwt");
  } catch {
    // Storage can be blocked; the cookie still decides.
  }
  window.location.reload();
}

const FOLLOW_KEY = "tmx-sync-follow-active";

/**
 * A crash right after a switch can leave the window signed in as the account
 * it left. Once per window, sign in as the active account again.
 */
export async function followActiveAccount(api: PluginApiClient): Promise<void> {
  if (!isDesktop() || sessionStorage.getItem(FOLLOW_KEY)) return;
  const { data } = await api.get<{
    accounts: DesktopAccount[];
    current?: string;
  }>("/accounts");
  sessionStorage.setItem(FOLLOW_KEY, "1");
  const active = data.accounts.find((account) => account.active);
  if (!active || !data.current || active.id === data.current) return;
  const switched = await api.post<{ token?: string }>("/accounts/switch", {
    userId: active.id,
  });
  reloadApp(switched.data.token);
}
