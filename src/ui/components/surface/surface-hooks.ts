import { createContext, useCallback, useContext, useMemo } from "react";
import type {
  SurfaceKind,
  EditingWidth,
  ConfirmOptions,
} from "@/components/surface/surface-scope";

export interface ScopeValue {
  kind: SurfaceKind;
  overlay: HTMLElement | null;
  openView: (id: string, width: EditingWidth) => void;
  closeView: (id: string) => void;
  topView: string | null;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  close: (() => void) | null;
}

export const ScopeContext = createContext<ScopeValue | null>(null);

/** Which kind of surface this code renders in, or null outside any. */
export function useSurfaceKind(): SurfaceKind | null {
  return useContext(ScopeContext)?.kind ?? null;
}

/**
 * Opens a view on the surface without drawing into it, for a plugin frame
 * that grows over the surface itself. Null outside any surface.
 */
export function useSurfaceCover(): {
  overlay: HTMLElement | null;
  openView: (id: string, width: EditingWidth) => void;
  closeView: (id: string) => void;
} | null {
  const scope = useContext(ScopeContext);
  const overlay = scope?.overlay ?? null;
  const openView = scope?.openView;
  const closeView = scope?.closeView;
  return useMemo(
    () => (openView && closeView ? { overlay, openView, closeView } : null),
    [overlay, openView, closeView],
  );
}

/** Closes the surface this code renders in, or null when it can't be closed. */
export function useSurfaceClose(): (() => void) | null {
  return useContext(ScopeContext)?.close ?? null;
}

/**
 * Asks a yes or no question over the surface that called it. Enter confirms
 * and Esc cancels, before a terminal can see the key.
 */
export function useConfirm(): (options: ConfirmOptions) => Promise<boolean> {
  const scope = useContext(ScopeContext);
  return useCallback(
    (options: ConfirmOptions) => {
      if (scope) return scope.confirm(options);
      const text = [options.title, options.description]
        .filter((part) => typeof part === "string")
        .join("\n\n");
      return Promise.resolve(window.confirm(text));
    },
    [scope],
  );
}
