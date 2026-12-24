/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { ActionRow, Pane } from "@/components/pane";
import { cn } from "@/lib/utils";

const STATE_KEY = "termixSubPage";
let nextToken = 0;
// A page that closed this tick; one opening right after reuses its entry
// (React runs effects twice in development).
let leaving: { token: number; timer: number } | null = null;

function tokenOf(state: unknown): number {
  const value = (state as Record<string, unknown> | null)?.[STATE_KEY];
  return typeof value === "number" ? value : 0;
}

// A tab switch adds an entry that copies the state, marker included, so the
// tab index is compared too.
function isEntry(token: number, tab: unknown): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return tokenOf(state) === token && state?.termixTab === tab;
}

/**
 * Browser back closes the sub page while it is open: opening one adds a
 * history entry, and leaving it any other way takes that entry back out.
 */
export function useBrowserBack(open: boolean, onBack: () => void) {
  const backRef = React.useRef(onBack);
  backRef.current = onBack;
  React.useEffect(() => {
    if (!open) return;
    const token = ++nextToken;
    let popped = false;
    const state = { ...(window.history.state ?? {}), [STATE_KEY]: token };
    const tab = state.termixTab;
    try {
      if (leaving && tokenOf(window.history.state) === leaving.token) {
        window.clearTimeout(leaving.timer);
        window.history.replaceState(state, "");
      } else window.history.pushState(state, "");
      leaving = null;
    } catch {
      return;
    }
    const onPop = (event: PopStateEvent) => {
      // Back past this page closes it; a newer sub page closing does not.
      if (tokenOf(event.state) >= token) return;
      popped = true;
      backRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (popped || !isEntry(token, tab)) return;
      if (leaving) window.clearTimeout(leaving.timer);
      leaving = {
        token,
        timer: window.setTimeout(() => {
          leaving = null;
          if (isEntry(token, tab)) window.history.back();
        }, 0),
      };
    };
  }, [open]);
}

/** The row on top of a sub page: Back, the title, then actions at the right. */
export function SubPageHeader({
  onBack,
  title,
  icon,
  status,
  actions,
  backLabel,
  className,
  children,
}: {
  onBack: () => void;
  title?: React.ReactNode;
  icon?: React.ReactNode;
  /** Short dim text beside the title, like a state or a time. */
  status?: React.ReactNode;
  actions?: React.ReactNode;
  backLabel?: string;
  className?: string;
  /** More parts after the title, like a state badge or view tabs. */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <ActionRow
      data-slot="sub-page-header"
      className={cn("gap-2 px-2", className)}
      end={actions}
    >
      <Button variant="ghost" onClick={onBack} className="shrink-0 px-2">
        <ArrowLeftIcon />
        {backLabel ?? t("common.back")}
      </Button>
      {icon && (
        <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
          {icon}
        </span>
      )}
      {title && (
        <span className="min-w-0 truncate text-normal font-strong text-fg">
          {title}
        </span>
      )}
      {status && (
        <span className="min-w-0 shrink truncate text-small text-fg-dim has-data-[slot=badge]:shrink-0">
          {status}
        </span>
      )}
      {children}
    </ActionRow>
  );
}

/**
 * Props for the root of a sub page that draws its own header: Escape and
 * the browser back button go back, and focus moves in so Escape works.
 */
export function useSubPage(
  onBack: () => void,
  { history = true }: { history?: boolean } = {},
) {
  const rootRef = React.useRef<HTMLDivElement>(null);
  useBrowserBack(history, onBack);
  React.useEffect(() => {
    const root = rootRef.current;
    if (root && !root.contains(document.activeElement))
      root.focus({ preventScroll: true });
  }, []);
  return {
    ref: rootRef,
    tabIndex: -1,
    "data-slot": "sub-page",
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      onBack();
    },
  };
}

/**
 * A page opened from a screen, drawn inside the tab or pane that opened it.
 * Back, Escape and the browser back button all go back. A footer (Save and
 * Cancel) stays pinned at the bottom while the body scrolls.
 */
export function SubPage({
  onBack,
  title,
  icon,
  status,
  actions,
  backLabel,
  toolbar,
  footer,
  scroll = true,
  history = true,
  className,
  children,
}: {
  onBack: () => void;
  title?: React.ReactNode;
  icon?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  backLabel?: string;
  /** A band under the header, like tabs or filters. */
  toolbar?: React.ReactNode;
  footer?: React.ReactNode;
  /** False when the body scrolls itself. */
  scroll?: boolean;
  /** False when the opener already ties this page to browser history. */
  history?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const root = useSubPage(onBack, { history });
  return (
    <div
      {...root}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-content outline-none"
    >
      <SubPageHeader
        onBack={onBack}
        title={title}
        icon={icon}
        status={status}
        actions={actions}
        backLabel={backLabel}
      />
      {toolbar && (
        <Pane
          edge="top"
          className="flex min-h-action-row shrink-0 items-center gap-2 px-3 py-1"
        >
          {toolbar}
        </Pane>
      )}
      <Pane
        edge="top"
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          scroll && "overflow-y-auto thin-scrollbar",
          className,
        )}
      >
        {children}
      </Pane>
      {footer && (
        <Pane
          as="footer"
          edge="top"
          className="flex shrink-0 items-center gap-2 px-3 py-2"
        >
          {footer}
        </Pane>
      )}
    </div>
  );
}
