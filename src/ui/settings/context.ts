import * as React from "react";
import type { UserPreferences } from "@/main-axios";
import { saveUserPreferences } from "@/api/open-tabs-api";
import type { Host } from "@/types/ui-types";
import type { Viewer } from "./places";

export interface SettingsContextValue {
  username: string;
  isAdmin: boolean;
  onLogout?: () => void;
  userPrefs?: UserPreferences;
  onPrefsChange?: (prefs: Partial<UserPreferences>) => void;
  onOpenHostTab?: (host: Host) => void;
  /** Opens another place, and a setting in it when given. */
  go: (place: string, setting?: string) => void;
  viewer: Viewer;
  /** The setting a search or a link asked for, and a number new on each ask. */
  target?: string;
  request?: number;
}

export const SettingsContext = React.createContext<SettingsContextValue>({
  username: "",
  isAdmin: false,
  go: () => {},
  viewer: { isAdmin: false, isDesktop: false, has: () => false },
});

export function useSettings(): SettingsContextValue {
  return React.useContext(SettingsContext);
}

/** Saves account preferences in the background; a failure keeps the local value. */
export function savePrefs(prefs: Partial<UserPreferences>): void {
  void saveUserPreferences(prefs).catch(() => {});
}
