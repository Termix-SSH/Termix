import type { ConfirmOptions } from "@/components/surface/surface-scope";

type Confirm = (options: ConfirmOptions) => Promise<boolean>;
type Guard = (confirm?: Confirm) => boolean | Promise<boolean>;

const guards = new Map<string, Guard>();
const dirtyProbes = new Map<string, () => boolean>();

/**
 * Lets a tab with no session handle, like Manage, ask before it closes.
 * Returns the unregister function.
 */
export function registerTabCloseGuard(
  tabId: string,
  guard: Guard,
  /** Says without asking whether the guard would ask. */
  isDirty?: () => boolean,
): () => void {
  guards.set(tabId, guard);
  if (isDirty) dirtyProbes.set(tabId, isDirty);
  return () => {
    if (guards.get(tabId) !== guard) return;
    guards.delete(tabId);
    dirtyProbes.delete(tabId);
  };
}

/** Whether the tab may close: true when it has no guard or the guard agrees. */
export async function canCloseTab(
  tabId: string,
  confirm?: Confirm,
): Promise<boolean> {
  const guard = guards.get(tabId);
  return guard ? await guard(confirm) : true;
}

/** Whether closing the tab now would ask first (it holds unsaved work). */
export function hasTabCloseGuard(tabId: string): boolean {
  if (!guards.has(tabId)) return false;
  return dirtyProbes.get(tabId)?.() ?? true;
}
