import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { PanelShell } from "@/components/panel-layout";
import { Pane } from "@/components/pane";
import { SubPageHeader } from "@/components/sub-page";
import { WarningLine } from "@/components/careful-mark";
import { useBrowserBack } from "@/components/use-sub-page";
import { createListeners } from "@/lib/listeners";
import {
  PROMPT_BUTTON,
  PROMPT_DESTRUCTIVE_BUTTON,
  PROMPT_PRIMARY_BUTTON,
} from "./prompt-styles";
import {
  type SurfaceKind,
  type ConfirmOptions,
  ScopeContext,
  type ScopeValue,
  questionAsked,
} from "@/components/surface/surface-hooks";
import { keepTabInside, usePromptFocus } from "./use-prompt-focus";

/**
 * A surface is a sidebar panel, a tab or a split pane. Inline views and
 * confirmations draw over the surface that asked, never over the whole app.
 */

export type EditingWidth = boolean | "wide";

interface PendingConfirm extends ConfirmOptions {
  id: number;
  resolve: (ok: boolean) => void;
}

const INERT_AFTER_MS = 300;

// Only the most recently opened confirm, anywhere in the app, owns the keyboard.
const keyOwners: number[] = [];

export function SurfaceScope({
  kind = "panel",
  onClose,
  className,
  children,
}: {
  kind?: SurfaceKind;
  /** Closes whatever this surface is, like the tab it fills. */
  onClose?: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  const [views, setViews] = useState<string[]>([]);
  const [confirms, setConfirms] = useState<PendingConfirm[]>([]);
  const nextConfirm = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const hasClose = !!onClose;
  const close = useMemo(
    () => (hasClose ? () => closeRef.current?.() : null),
    [hasClose],
  );

  const openView = useCallback((id: string) => {
    setViews((prev) => [...prev.filter((view) => view !== id), id]);
  }, []);
  const closeView = useCallback((id: string) => {
    setViews((prev) => prev.filter((view) => view !== id));
  }, []);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        questionAsked.emit();
        const id = ++nextConfirm.current;
        setConfirms((prev) => [...prev, { ...options, id, resolve }]);
      }),
    [],
  );

  const settle = useCallback((id: number, ok: boolean) => {
    setConfirms((prev) => {
      prev.find((c) => c.id === id)?.resolve(ok);
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  // A scope that unmounts with a question open answers it with no.
  const confirmsRef = useRef(confirms);
  confirmsRef.current = confirms;
  useEffect(
    () => () => confirmsRef.current.forEach((c) => c.resolve(false)),
    [],
  );

  const value = useMemo<ScopeValue>(
    () => ({
      kind,
      overlay,
      openView,
      closeView,
      topView: views.at(-1) ?? null,
      confirm,
      close,
    }),
    [kind, overlay, openView, closeView, views, confirm, close],
  );

  // The page under a view goes inert, so a screen reader does not read it. Not
  // at once: a closing menu first hands focus back to it, which the view undoes.
  const covering = views.length > 0;
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!covering) return;
    const timer = setTimeout(() => setCovered(true), INERT_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setCovered(false);
    };
  }, [covering]);

  const current = confirms[0];

  return (
    <ScopeContext.Provider value={value}>
      <div
        data-surface={kind}
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 flex-col",
          className,
        )}
      >
        <div className="contents" inert={covering && covered}>
          {children}
        </div>
        <div
          ref={setOverlay}
          className={cn(
            "absolute inset-0 z-40 flex flex-col bg-content",
            views.length === 0 && "hidden",
          )}
        />
        {current && (
          <ConfirmCard
            key={current.id}
            options={current}
            onSettle={(ok) => settle(current.id, ok)}
          />
        )}
      </div>
    </ScopeContext.Provider>
  );
}

function ConfirmCard({
  options,
  onSettle,
}: {
  options: ConfirmOptions;
  onSettle: (ok: boolean) => void;
}) {
  const { t } = useTranslation();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const destructive = options.destructive ?? true;
  const box = options.checkbox;
  const [checked, setChecked] = useState(box?.checked === true);
  const boxId = useId();
  const settleRef = useRef(onSettle);
  settleRef.current = onSettle;

  useEffect(() => {
    const owner = Math.random();
    keyOwners.push(owner);
    const previous = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (keyOwners[keyOwners.length - 1] !== owner) return;
      if (e.key !== "Enter" && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      settleRef.current(e.key === "Enter");
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      keyOwners.splice(keyOwners.indexOf(owner), 1);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, []);

  return (
    <PanePrompt
      open
      role="alertdialog"
      labelledBy={titleId}
      title={options.title}
      titleId={titleId}
      description={
        checked && box?.checkedDescription !== undefined
          ? box.checkedDescription
          : options.description
      }
      tone={destructive ? "destructive" : "default"}
      onCancel={() => onSettle(false)}
      actions={
        <>
          <button
            type="button"
            onClick={() => onSettle(false)}
            className={PROMPT_BUTTON}
          >
            {options.cancelLabel ?? t("common.cancel")}
          </button>
          <button
            ref={confirmRef}
            type="button"
            onClick={() => onSettle(true)}
            className={
              destructive ? PROMPT_DESTRUCTIVE_BUTTON : PROMPT_PRIMARY_BUTTON
            }
          >
            {(checked && box?.checkedConfirmLabel) ||
              options.confirmLabel ||
              (destructive ? t("common.delete") : t("common.confirm"))}
            <span aria-hidden className="ms-1">
              ↵
            </span>
          </button>
        </>
      }
    >
      {options.warning && <WarningLine>{options.warning}</WarningLine>}
      {box && (
        <label
          htmlFor={boxId}
          className="flex cursor-pointer items-center gap-2 text-normal text-fg"
        >
          <input
            id={boxId}
            type="checkbox"
            className="size-icon accent-accent"
            checked={checked}
            onChange={(e) => {
              setChecked(e.target.checked);
              box.onChange?.(e.target.checked);
            }}
          />
          {box.label}
        </label>
      )}
    </PanePrompt>
  );
}

/**
 * A small card over the surface it sits in. Confirmations use it, and so do
 * prompts that belong to a connection, like a sudo password.
 */
export function PanePrompt({
  open,
  title,
  titleId,
  description,
  icon,
  tone = "default",
  actions,
  onCancel,
  role = "dialog",
  labelledBy,
  layer = "pane",
  quiet = false,
  backgroundColor,
  className,
  children,
}: {
  open: boolean;
  title: React.ReactNode;
  titleId?: string;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: "default" | "destructive";
  actions?: React.ReactNode;
  /** Clicking the dimmed backdrop. */
  onCancel?: () => void;
  role?: "dialog" | "alertdialog";
  labelledBy?: string;
  /**
   * "connection" covers a connecting surface (a terminal waiting on a login)
   * with an opaque backdrop, above everything the surface draws.
   */
  layer?: "pane" | "connection";
  /** Never takes the focus, only says it is there, for one nobody asked for. */
  quiet?: boolean;
  /** Backdrop color for the connection layer, usually the terminal theme. */
  backgroundColor?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const fallbackId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  usePromptFocus(boxRef, open && !quiet);
  if (!open) return null;
  const headingId = titleId ?? fallbackId;
  return (
    <div
      className={cn(
        "absolute inset-0 flex items-center justify-center overflow-y-auto p-4",
        layer === "connection" ? "z-500 bg-content" : "z-50 bg-overlay",
      )}
      style={
        layer === "connection" && backgroundColor
          ? { backgroundColor }
          : undefined
      }
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel?.();
      }}
    >
      <div
        ref={boxRef}
        tabIndex={-1}
        onKeyDown={(event) => {
          keepTabInside(event);
          if (event.key !== "Escape" || !onCancel || event.defaultPrevented)
            return;
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }}
        role={role}
        data-area="float"
        aria-modal="true"
        aria-labelledby={labelledBy ?? headingId}
        className={cn(
          "my-auto flex w-dialog max-w-full flex-col rounded-card line-box bg-frame shadow-dialog outline-none",
          tone === "destructive" && "border-error",
          className,
        )}
      >
        <div className="flex items-start gap-2 px-4 pt-4">
          {icon && (
            <span
              className={cn(
                "shrink-0 [&_svg]:size-icon",
                tone === "destructive" ? "text-error" : "text-link",
              )}
            >
              {icon}
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <h2 id={headingId} className="text-medium font-strong text-fg">
              {title}
            </h2>
            {quiet && (
              <span role="alert" className="sr-only">
                {title}
              </span>
            )}
            {description && (
              <div className="text-normal text-fg-dim">{description}</div>
            )}
          </div>
        </div>
        {children && <div className="px-4 pt-3">{children}</div>}
        {actions && (
          <div className="flex flex-wrap justify-end gap-2 p-4">{actions}</div>
        )}
        {!actions && <div className="h-4" />}
      </div>
    </div>
  );
}

/** The main area's surface, for views opened by code drawn outside it. */
let lent: ScopeValue | null = null;
const lentChanged = createListeners();
const lendSurface = (scope: ScopeValue | null) => {
  lent = scope;
  lentChanged.emit();
};

/** Rendered inside the surface that takes those views. */
export function LendSurface(): null {
  const scope = useContext(ScopeContext);
  useLayoutEffect(() => lendSurface(scope), [scope]);
  useLayoutEffect(() => () => lendSurface(null), []);
  return null;
}

const BorrowedContext = createContext<{
  scope: ScopeValue | null;
  place: string;
} | null>(null);

/**
 * Inline views under this have no surface of their own and open in the lent
 * one. They close when `place` changes, so they never hide a newer page.
 */
export function BorrowedSurface({
  place,
  children,
}: {
  place: string;
  children: React.ReactNode;
}) {
  const scope = useSyncExternalStore(lentChanged.subscribe, () => lent);
  const value = useMemo(() => ({ scope, place }), [scope, place]);
  return (
    <BorrowedContext.Provider value={value}>
      {children}
    </BorrowedContext.Provider>
  );
}

/**
 * A view that takes over the surface it was opened
 * from, with a Back button.
 */
export function InlineView({
  open,
  onOpenChange,
  title,
  icon,
  status,
  actions,
  header,
  footer,
  onBeforeClose,
  scroll = true,
  bare = false,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  icon?: React.ReactNode;
  status?: React.ReactNode;
  actions?: React.ReactNode;
  /** Replaces the Back row, like a form's action row. */
  header?: React.ReactNode;
  /** Pinned under the body, usually Cancel and Save. */
  footer?: React.ReactNode;
  /** Return false to stay open, for an unsaved changes guard. */
  onBeforeClose?: () => boolean | Promise<boolean>;
  scroll?: boolean;
  /** Draw children edge to edge, for views with their own bands. */
  bare?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const own = useContext(ScopeContext);
  const borrowed = useContext(BorrowedContext);
  const scope = own ?? borrowed?.scope ?? null;
  const id = useId();
  const { openView, closeView } = scope ?? {};

  useLayoutEffect(() => {
    if (!open || !openView || !closeView) return;
    openView(id);
    return () => closeView(id);
  }, [open, id, openView, closeView]);

  // Closing hands focus back to what opened the view, once the page under
  // it is no longer inert.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      setTimeout(() => {
        const active = document.activeElement;
        if ((!active || active === document.body) && opener?.isConnected)
          opener.focus({ preventScroll: true });
      }, 0);
    };
  }, [open]);

  const overlay = scope?.overlay;

  const requestClose = useCallback(async () => {
    if (onBeforeClose && !(await onBeforeClose())) return;
    onOpenChange(false);
  }, [onBeforeClose, onOpenChange]);
  useBrowserBack(open, () => void requestClose());

  const place = borrowed?.place;
  const openedAt = useRef(place);
  useEffect(() => {
    const moved = open && place !== openedAt.current;
    openedAt.current = place;
    if (moved) void requestClose();
  }, [open, place, requestClose]);

  // Focus moves into the view so Escape works at once. It is hidden until
  // the scope makes it the top view, and a hidden box can't take focus.
  const rootRef = useRef<HTMLDivElement>(null);
  const top = !scope || scope.topView === id;
  useEffect(() => {
    const root = rootRef.current;
    if (open && top && root && !root.contains(document.activeElement))
      root.focus({ preventScroll: true });
  }, [open, top]);
  // The page under it never keeps focus, even when a closing menu hands it
  // back to the button that opened this view.
  useEffect(() => {
    const surface = overlay?.parentElement;
    if (!open || !top || !overlay || !surface) return;
    // The covered page sits before the overlay; prompts come after it.
    const covered = (node: Node | null) =>
      !!node &&
      !!(
        overlay.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING
      );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onFocusIn = (event: FocusEvent) => {
      if (!covered(event.target as Node | null)) return;
      // Wait a tick, so the page's own focus handlers (like a tooltip) run
      // first and then see the blur.
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (covered(document.activeElement))
          rootRef.current?.focus({ preventScroll: true });
      }, 0);
    };
    surface.addEventListener("focusin", onFocusIn);
    return () => {
      clearTimeout(timer);
      surface.removeEventListener("focusin", onFocusIn);
    };
  }, [open, top, overlay]);

  if (!open) return null;

  // data-overlay lets a plugin's background frame tell the shell it is
  // showing something, so the shell draws that frame over the page.
  const view = (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-overlay=""
      data-slot="sub-page"
      className={cn(
        "absolute inset-0 flex flex-col bg-content outline-none",
        scope && scope.topView !== id && "hidden",
      )}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          void requestClose();
        }
      }}
    >
      {header ?? (
        <SubPageHeader
          onBack={() => void requestClose()}
          icon={icon}
          title={title}
          status={status}
          actions={actions}
        />
      )}
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        <PanelShell chrome={false} footer={footer} scroll={scroll}>
          {bare ? (
            children
          ) : (
            <div
              className={cn(
                "flex w-full flex-col gap-3 p-3",
                !scroll && "min-h-0 flex-1",
                className,
              )}
            >
              {children}
            </div>
          )}
        </PanelShell>
      </Pane>
    </div>
  );

  if (scope?.overlay) return createPortal(view, scope.overlay);
  if (scope) return null;
  // No surface to sit in, so it is a dialog over everything.
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={typeof title === "string" ? title : undefined}
      className="screen-fill z-50 bg-content"
      onKeyDown={keepTabInside}
    >
      {view}
    </div>,
    document.body,
  );
}
