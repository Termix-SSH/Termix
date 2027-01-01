import { createContext, useCallback, useContext, useMemo } from "react";
import { createListeners } from "@/lib/listeners";

/** Told when a question is about to show over a surface. */
export const questionAsked = createListeners();

export type SurfaceKind = "panel" | "tab" | "pane";

export interface ConfirmOptions {
  title: string;
  description?: React.ReactNode;
  /** A line with a warning icon, like a host marked to be careful with. */
  warning?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button. Defaults to true, since most confirms delete. */
  destructive?: boolean;
  /**
   * A checkbox under the description, like "Delete permanently". onChange
   * hears every change, so read its last value once the answer is yes.
   * Termix 26.11.3; older versions draw no checkbox.
   */
  checkbox?: ConfirmCheckbox;
}

interface ConfirmCheckbox {
  label: string;
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  /** Used instead of the description while it is ticked. */
  checkedDescription?: React.ReactNode;
  /** Used instead of the confirm label while it is ticked. */
  checkedConfirmLabel?: string;
}

export interface ScopeValue {
  kind: SurfaceKind;
  overlay: HTMLElement | null;
  openView: (id: string) => void;
  closeView: (id: string) => void;
  topView: string | null;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  close: (() => void) | null;
}

export const ScopeContext = createContext<ScopeValue | null>(null);

/** The lent surface, for code that renders outside any. */
export const BorrowedContext = createContext<{
  scope: ScopeValue | null;
  place: string;
} | null>(null);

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
  openView: (id: string) => void;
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
  const own = useContext(ScopeContext);
  const borrowed = useContext(BorrowedContext);
  const scope = own ?? borrowed?.scope ?? null;
  return useCallback(
    (options: ConfirmOptions) => {
      if (scope) return scope.confirm(options);
      const text = [options.title, options.description, options.warning]
        .filter((part) => typeof part === "string")
        .join("\n\n");
      return Promise.resolve(window.confirm(text));
    },
    [scope],
  );
}
