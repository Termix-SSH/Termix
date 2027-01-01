import { SubPageHeader } from "@/components/sub-page";
import { useBrowserBack } from "@/components/use-sub-page";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { XIcon } from "@/components/icons";
import { IconButton } from "@/components/button";
import { ActionRow, Pane } from "@/components/pane";
import { FormStackContext } from "@/components/form-stack-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

/**
 * The five layouts every screen uses (rules.md). A screen fills in the
 * parts; it can't move them. The lines between parts come from Pane.
 */

/** a. Full: the content fills the whole area. Terminal, desktop, editor. */
export function FullLayout({
  children,
  side,
  className,
}: {
  children: React.ReactNode;
  /** A side list beside the content. */
  side?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-layout="full"
      className={cn("flex min-h-0 min-w-0 flex-1", className)}
    >
      <Pane className="relative flex min-w-0 flex-1 flex-col">{children}</Pane>
      {side}
    </div>
  );
}

/**
 * A phone gets more rows instead of buttons past the edge, and the search box
 * keeps a width you can read what you typed in.
 */
const PHONE_ACTION_ROW = cn(
  "h-auto min-h-action-row flex-wrap py-1",
  "*:data-[slot=action-end]:grow *:data-[slot=action-end]:flex-wrap *:data-[slot=action-end]:justify-end",
  "[&_[data-slot=search-box]]:w-auto [&_[data-slot=search-box]]:grow [&_[data-slot=search-box]]:basis-40",
);

/**
 * b. Table: one action row (main button first, other buttons, then filter
 * and view options at the right), then a table edge to edge. Places, like
 * the file manager's, sit in a list at the left.
 */
export function TableLayout({
  actions,
  end,
  places,
  band,
  children,
  className,
}: {
  actions?: React.ReactNode;
  end?: React.ReactNode;
  places?: React.ReactNode;
  /** A short step under the action row, like "Move 3 hosts to folder". */
  band?: React.ReactNode;
  /** The table, or an empty, loading or error state. */
  children: React.ReactNode;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const main = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <ActionRow end={end} className={isMobile ? PHONE_ACTION_ROW : ""}>
        {actions}
      </ActionRow>
      {band && (
        <Pane
          edge="top"
          data-slot="action-band"
          className="flex min-h-action-row shrink-0 flex-wrap items-center gap-2 px-3 py-1"
        >
          {band}
        </Pane>
      )}
      <Pane edge="top" className="flex min-h-0 flex-1 flex-col">
        {children}
      </Pane>
    </div>
  );
  return (
    <div
      data-layout="table"
      className={cn("flex min-h-0 min-w-0 flex-1", className)}
    >
      {places && !isMobile && (
        <Pane as="nav" className="w-list shrink-0 overflow-y-auto">
          {places}
        </Pane>
      )}
      {places && !isMobile ? (
        <Pane edge="start" className="flex min-w-0 flex-1 flex-col">
          {main}
        </Pane>
      ) : (
        main
      )}
    </div>
  );
}

/**
 * c. List and detail: a list at the left, the chosen item at the right,
 * Save pinned at the bottom when it is a form. On a phone the list comes
 * first, then the item with a back arrow.
 */
export function ListDetailLayout({
  list,
  listHeader,
  widerList = false,
  detail,
  footer,
  showDetail,
  onBack,
  className,
}: {
  list: React.ReactNode;
  /** A search box above a long list. */
  listHeader?: React.ReactNode;
  widerList?: boolean;
  detail: React.ReactNode;
  /** Buttons pinned under the detail, Save last. */
  footer?: React.ReactNode;
  /** On a phone: true shows the item, false the list. */
  showDetail?: boolean;
  onBack?: () => void;
  className?: string;
}) {
  const isMobile = useIsMobile();
  // On a phone the item is a sub page: Back, Escape and browser back.
  const phoneDetail = isMobile && !!showDetail && !!onBack;
  useBrowserBack(phoneDetail, () => onBack?.());
  const listPane = (
    <Pane
      as="nav"
      className={cn(
        "flex min-h-0 flex-col",
        isMobile ? "flex-1" : "w-list shrink-0",
      )}
      style={
        !isMobile && widerList
          ? { width: "calc(var(--tmx-list) + var(--tmx-space-6))" }
          : undefined
      }
    >
      {listHeader && (
        <Pane edge="none" className="shrink-0 p-2 line-b">
          {listHeader}
        </Pane>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>
    </Pane>
  );
  const detailPane = (
    <Pane
      edge={isMobile ? "none" : "start"}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={
        phoneDetail
          ? (event: React.KeyboardEvent) => {
              if (event.key !== "Escape" || event.defaultPrevented) return;
              event.stopPropagation();
              onBack?.();
            }
          : undefined
      }
    >
      {phoneDetail && <SubPageHeader onBack={() => onBack?.()} />}
      <Pane
        edge={phoneDetail ? "top" : "none"}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {detail}
      </Pane>
      {footer && (
        <Pane
          as="footer"
          edge="top"
          className="flex h-action-row shrink-0 items-center justify-end gap-2 px-3 pointer-coarse:h-auto pointer-coarse:min-h-action-row pointer-coarse:py-1"
        >
          {footer}
        </Pane>
      )}
    </Pane>
  );
  return (
    <div
      data-layout="list-detail"
      className={cn("flex min-h-0 min-w-0 flex-1", className)}
    >
      {/* Each keeps its place, so turning a phone keeps a half filled form. */}
      {(!isMobile || !showDetail) && listPane}
      {(!isMobile || showDetail) && detailPane}
    </div>
  );
}

/**
 * d. Cards: one action row, then the card grid (components/card-grid), which
 * scrolls on its own. On a phone the grid is one column.
 */
export function CardsLayout({
  actions,
  end,
  children,
  className,
}: {
  actions?: React.ReactNode;
  end?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      data-layout="cards"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}
    >
      <ActionRow end={end}>{actions}</ActionRow>
      <Pane edge="top" className="flex min-h-0 min-w-0 flex-1 flex-col">
        {children}
      </Pane>
    </div>
  );
}

/** e. Short form: one narrow centered column. Login, first run, Add host. */
export function ShortFormLayout({
  header,
  children,
  footer,
  below,
  className,
}: {
  header?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** Text that may arrive late: it hangs under the column, so nothing moves. */
  below?: React.ReactNode;
  className?: string;
}) {
  return (
    <Pane
      data-layout="short-form"
      className={cn(
        "flex min-h-0 flex-1 justify-center overflow-y-auto p-4",
        className,
      )}
    >
      <div className="relative my-auto flex w-form-width min-w-0 max-w-full flex-col gap-4 py-6">
        {header}
        <FormStackContext.Provider value>{children}</FormStackContext.Provider>
        {footer && (
          <div className="flex items-center justify-end gap-2">{footer}</div>
        )}
        {below && <div className="absolute inset-x-0 top-full">{below}</div>}
      </div>
    </Pane>
  );
}

/**
 * A list beside a terminal, on top of the Full layout. On a phone it comes
 * up from the bottom instead.
 */
export function SideList({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  if (!open) return null;
  const body = (
    <>
      <div className="flex h-tool-row shrink-0 items-center gap-2 ps-3 pe-1">
        <span className="min-w-0 flex-1 truncate font-strong">{title}</span>
        <IconButton label={t("common.close")} onClick={onClose}>
          <XIcon />
        </IconButton>
      </div>
      <Pane edge="top" className="min-h-0 flex-1 overflow-y-auto">
        {children}
      </Pane>
    </>
  );
  if (isMobile) {
    return (
      <Pane
        as="aside"
        area="float"
        edge="top"
        aria-label={title}
        className="fixed inset-x-0 bottom-0 z-40 flex h-1/2 flex-col pb-[env(safe-area-inset-bottom)] shadow-dialog"
      >
        {body}
      </Pane>
    );
  }
  return (
    <Pane
      as="aside"
      edge="start"
      aria-label={title}
      className="flex w-side-list shrink-0 flex-col"
    >
      {body}
    </Pane>
  );
}
