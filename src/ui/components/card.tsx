/* eslint-disable react-refresh/only-export-components */
import * as React from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";
import { LoadingState } from "@/components/loading-state";
import { useFocusableWhileScrolling } from "@/lib/scroll-focus";

interface CardContextValue {
  /** The outer card shows a header, so an inner one leaves its own out. */
  header: boolean;
  /** Where an inner card puts its header actions. */
  actions: HTMLElement | null;
  /** The body has no padding, so a list in it runs to the card's lines. */
  flush: boolean;
}

const CardContext = React.createContext<CardContextValue | null>(null);

/** True inside a Card, which already draws the box. */
export function useInCard(): boolean {
  return React.useContext(CardContext) !== null;
}

/** For a page opened from inside a card, whose own cards draw their boxes. */
export function OutsideCard({ children }: { children: React.ReactNode }) {
  return <CardContext.Provider value={null}>{children}</CardContext.Provider>;
}

/** True inside a flush Card, so a list there draws no box of its own. */
export function useFlushCard(): boolean {
  return React.useContext(CardContext)?.flush ?? false;
}

export const cardHeadClass =
  "card-head flex h-row shrink-0 items-center gap-2 line-b px-3 pointer-coarse:h-auto pointer-coarse:min-h-row pointer-coarse:py-1";

export const cardFrameClass = "rounded-card line-box bg-frame";

type CardProps = Omit<React.ComponentProps<"div">, "title"> & {
  /** The one title. Leave out for a card that is only a body. */
  title?: React.ReactNode;
  icon?: React.ReactNode;
  /** Buttons, menus and filters at the right of the header. */
  actions?: React.ReactNode;
  /** A row under the header for search and filters, with a line under it. */
  toolbar?: React.ReactNode;
  /** A row pinned to the bottom of the card, under a line. */
  footer?: React.ReactNode;
  onTitleClick?: () => void;
  titleAs?: "span" | "h2" | "h3";
  /** Shows the loading state inside the card until the data is ready. */
  loading?: boolean;
  loadingLabel?: string;
  /** Shown in place of the body when the data failed to load. */
  error?: React.ReactNode;
  /** Shown in place of the body when there is nothing to show. */
  empty?: React.ReactNode;
  /** No padding around the body, for lists and charts that fill the card. */
  flush?: boolean;
  /** The body scrolls when it is taller than the card. On by default. */
  scroll?: boolean;
  /** Caps the body height in px, for long lists in a card of natural height. */
  maxBodyHeight?: number;
  bodyClassName?: string;
  as?: "div" | "section";
  /** Kept for old callers. */
  size?: "default" | "sm";
};

/**
 * The one card: a rounded box in the frame color with one line around it,
 * one header row (icon, title, actions at the right), a body that scrolls
 * inside the box and an optional footer pinned to the bottom. A card inside
 * a card draws no second box and no second header; its header actions move
 * into the outer header.
 */
export function Card({
  title,
  icon,
  actions,
  toolbar,
  footer,
  onTitleClick,
  titleAs = "span",
  loading = false,
  loadingLabel,
  error,
  empty,
  flush = false,
  scroll = true,
  maxBodyHeight,
  bodyClassName,
  as = "div",
  size = "default",
  className,
  children,
  ...props
}: CardProps) {
  const parent = React.useContext(CardContext);
  const [slot, setSlot] = React.useState<HTMLSpanElement | null>(null);
  const nested = parent !== null;
  const ownHeader =
    (title != null || icon != null || actions != null) &&
    !(nested && parent.header);
  const Frame = as;
  const frame = !nested && cardFrameClass;
  const context = React.useMemo<CardContextValue>(
    () => ({ header: ownHeader, actions: ownHeader ? slot : null, flush }),
    [ownHeader, slot, flush],
  );

  const simple = !ownHeader && footer == null && toolbar == null && !nested;
  const body = React.useRef<HTMLDivElement>(null);
  useFocusableWhileScrolling(body, scroll && !simple);

  // A card with only a body keeps the old simple look: padded children.
  if (simple) {
    const plain = loading || error != null || empty != null;
    return (
      <Frame
        data-slot="card"
        data-size={size}
        className={cn(
          "group/card flex min-w-0 flex-col overflow-hidden text-normal text-fg",
          !flush && "gap-3 p-3 data-[size=sm]:gap-2",
          frame,
          className,
        )}
        {...props}
      >
        <CardContext.Provider value={context}>
          {plain ? (
            <CardState
              loading={loading}
              loadingLabel={loadingLabel}
              error={error}
              empty={empty}
            />
          ) : (
            children
          )}
        </CardContext.Provider>
      </Frame>
    );
  }

  const Title = titleAs;
  const movedActions =
    nested && parent.header && actions != null && parent.actions
      ? createPortal(actions, parent.actions)
      : null;

  return (
    <Frame
      data-slot="card"
      data-size={size}
      className={cn(
        "group/card flex min-h-0 min-w-0 flex-col text-normal text-fg",
        frame,
        !nested && "overflow-hidden",
        className,
      )}
      {...props}
    >
      {ownHeader && (
        <div data-slot="card-header" className={cardHeadClass}>
          {icon != null && (
            <span className="flex shrink-0 text-fg-dim [&_svg]:size-icon">
              {icon}
            </span>
          )}
          {onTitleClick ? (
            <button
              type="button"
              onClick={onTitleClick}
              className="min-w-0 flex-1 truncate text-start text-normal font-strong text-fg hover:text-link"
            >
              {title}
            </button>
          ) : (
            <Title className="min-w-0 flex-1 truncate text-normal font-strong text-fg">
              {title}
            </Title>
          )}
          <span
            data-slot="card-actions"
            ref={setSlot}
            className="flex shrink-0 items-center gap-1 empty:hidden"
          >
            {actions}
          </span>
        </div>
      )}
      {movedActions}
      {toolbar != null && (
        <div
          data-slot="card-toolbar"
          className="flex min-h-row shrink-0 items-center gap-2 line-b px-3 py-2"
        >
          {toolbar}
        </div>
      )}
      <div
        ref={body}
        data-slot="card-body"
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          scroll && "overflow-auto thin-scrollbar",
          !flush && "p-3",
          bodyClassName,
        )}
        style={maxBodyHeight ? { maxHeight: maxBodyHeight } : undefined}
      >
        <CardContext.Provider value={context}>
          {loading || error != null || empty != null ? (
            <CardState
              loading={loading}
              loadingLabel={loadingLabel}
              error={error}
              empty={empty}
            />
          ) : (
            children
          )}
        </CardContext.Provider>
      </div>
      {footer != null && (
        <div
          data-slot="card-footer"
          className="flex min-h-row shrink-0 items-center justify-end gap-2 line-t px-3 py-1"
        >
          {footer}
        </div>
      )}
    </Frame>
  );
}

function CardState({
  loading,
  loadingLabel,
  error,
  empty,
}: {
  loading: boolean;
  loadingLabel?: string;
  error?: React.ReactNode;
  empty?: React.ReactNode;
}) {
  if (loading) return <LoadingState label={loadingLabel} />;
  if (error != null)
    return (
      <div
        role="alert"
        data-slot="card-error"
        className="flex flex-1 items-center justify-center p-6 text-center text-normal text-error"
      >
        {error}
      </div>
    );
  return (
    <div
      data-slot="card-empty"
      className="flex flex-1 items-center justify-center p-6 text-center text-normal text-fg-dim"
    >
      {empty}
    </div>
  );
}
