import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useSyncExternalStore,
} from "react";
import { shallowEqual } from "@/lib/shallow-equal";
import type { ShellController } from "./types";
import type { ShellStore } from "./shell-store";
import type { TabStageStore } from "@/shell/stage/tab-stage-store";

export const ShellControllerContext = createContext<ShellStore | null>(null);
export const TabStageContext = createContext<TabStageStore | null>(null);

const noSubscription = () => () => {};

/**
 * One part of the live shell, or null outside it. The component redraws only
 * when what `select` returns changes, so pick values, not whole sections.
 */
export function useOptionalShell<T>(
  select: (shell: ShellController) => T,
): T | null {
  const store = useContext(ShellControllerContext);
  const last = useRef<{ value: T } | null>(null);
  const read = () => {
    if (!store) return null;
    const next = select(store.get());
    if (last.current && shallowEqual(last.current.value, next)) {
      return last.current.value;
    }
    last.current = { value: next };
    return next;
  };
  return useSyncExternalStore(store?.subscribe ?? noSubscription, read, read);
}

/** Like useOptionalShell, for core layout code. Throws outside the shell. */
export function useShell<T>(select: (shell: ShellController) => T): T {
  if (!useContext(ShellControllerContext)) {
    throw new Error("useShell outside the shell");
  }
  return useOptionalShell(select) as T;
}

const whole = (shell: ShellController) => shell;

/** Reads the shell when called, for event handlers. Never redraws. */
export function useShellReader(): () => ShellController | null {
  const store = useContext(ShellControllerContext);
  return useCallback(() => store?.get() ?? null, [store]);
}

/** The whole shell. Redraws on every change, so prefer useShell. */
export function useShellController(): ShellController {
  return useShell(whole);
}

/** The whole shell, or null outside it. */
export function useOptionalShellController(): ShellController | null {
  return useOptionalShell(whole);
}

export function useTabStageStore(): TabStageStore {
  const store = useContext(TabStageContext);
  if (!store) throw new Error("useTabStageStore outside the shell");
  return store;
}
