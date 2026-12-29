/**
 * The tabs closed in this window, newest first, for "Reopen closed tab".
 * Kept in memory only: it holds no secrets and each window has its own.
 */
import { useSyncExternalStore } from "react";
import { createId } from "@/lib/create-id";
import { createListeners } from "@/lib/listeners";
import type { Tab, TabType } from "@/types/ui-types";
import { isSessionTabType } from "@/registry/tab-registry";

export const CLOSED_TAB_LIMIT = 10;

export interface ClosedTab {
  id: string;
  type: TabType;
  instanceId: string;
  label: string;
  customLabel?: string;
  /** The saved host, or null for a tab without one, like a local terminal. */
  hostId: string | null;
  data?: Record<string, unknown>;
  /** The folder the shell was in, when shell integration knew it. */
  folder?: string | null;
  group?: string;
}

let closed: readonly ClosedTab[] = [];
const listeners = createListeners();

const SECRET_KEY = /pass|secret|token|private|credential|cookie|apikey|^key$/i;

/** A plain copy of tab data with anything that looks like a secret left out. */
export function withoutSecrets(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) return undefined;
  try {
    return JSON.parse(
      JSON.stringify(data, (key, value: unknown) =>
        SECRET_KEY.test(key) ? undefined : value,
      ),
    ) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/**
 * Adds a closed tab. Pages like Settings are left out (their menu rows open
 * them again), and so is a quick connect host, which only had its login in
 * the tab.
 */
export function rememberClosedTab(
  tab: Tab,
  {
    savedHost,
    folder,
  }: {
    savedHost: (id: string) => boolean;
    folder?: string | null;
  },
): void {
  if (tab.type === "dashboard" || tab.type === "split-screen") return;
  if (tab.host ? !savedHost(tab.host.id) : !isSessionTabType(tab.type)) return;
  const entry: ClosedTab = {
    id: createId(),
    type: tab.type,
    instanceId: tab.instanceId,
    label: tab.label,
    customLabel: tab.customLabel,
    hostId: tab.host?.id ?? null,
    data: withoutSecrets(tab.data),
    folder: folder ?? null,
    group: tab.group,
  };
  closed = [entry, ...closed].slice(0, CLOSED_TAB_LIMIT);
  listeners.emit();
}

/** Removes and returns one closed tab, the newest when no id is given. */
export function takeClosedTab(id?: string): ClosedTab | undefined {
  const entry = id ? closed.find((item) => item.id === id) : closed[0];
  if (!entry) return undefined;
  closed = closed.filter((item) => item !== entry);
  listeners.emit();
  return entry;
}

export function listClosedTabs(): readonly ClosedTab[] {
  return closed;
}

export function clearClosedTabs(): void {
  closed = [];
  listeners.emit();
}

export function useClosedTabs(): readonly ClosedTab[] {
  return useSyncExternalStore(listeners.subscribe, listClosedTabs);
}
