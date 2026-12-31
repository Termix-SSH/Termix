import * as React from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";
import { LoadingState } from "@/components/loading-state";
import { useFocusableWhileScrolling } from "@/lib/scroll-focus";
import { CardContext, type CardContextValue } from "@/components/card-context";

/** For a page opened from inside a card, whose own cards draw their boxes. */
export function OutsideCard({ children }: { children: React.ReactNode }) {
  return <CardContext.Provider value={null}>{children}</CardContext.Provider>;
}

const cardHeadClass =
  "card-head flex h-row shrink-0 items-center gap-2 line-b px-3 pointer-coarse:h-auto pointer-coarse:min-h-row pointer-coarse:py-1";

const cardFrameClass = "rounded-card line-box bg-frame";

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
};

/** What the body shows: the content, or why there is none yet. */
function CardContent({
  loading = false,
  loadingLabel,
  error,
  empty,
  children,
}: Pick<
  CardProps,
  "loading" | "loadingLabel" | "error" | "empty" | "children"
>) {
  if (!loading && error == null && empty == null) return children;
  return (
    <CardState
      loading={loading}
      loadingLabel={loadingLabel}
      error={error}
      empty={empty}
    />
  );
}

function CardHeader({
  title,
  icon,
  actions,
  onTitleClick,
  titleAs: Title = "span",
  slotRef,
}: Pick<
  CardProps,
  "title" | "icon" | "actions" | "onTitleClick" | "titleAs"
> & { slotRef: (node: HTMLSpanElement | null) => void }) {
  return (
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
        ref={slotRef}
        className="flex shrink-0 items-center gap-1 empty:hidden"
      >
        {actions}
      </span>
    </div>
  );
}

/**
 * The one card: a rounded box in the frame color with one line around it,
 * one header row (icon, title, actions at the right), a body that scrolls
 * inside the box and an optional footer pinned to the bottom. A card inside
 * a card draws no second box and no second header; its header actions move
 * into the outer header.
 */
export function Card(cardProps: CardProps) {
  const {
    title,
    icon,
    actions,
    toolbar,
    footer,
    onTitleClick,
    titleAs,
    loading,
    loadingLabel,
    error,
    empty,
    flush = false,
    scroll = true,
    maxBodyHeight,
    bodyClassName,
    as: Frame = "div",
    className,
    children,
    ...props
  } = cardProps;
  const parent = React.useContext(CardContext);
  const [slot, setSlot] = React.useState<HTMLSpanElement | null>(null);
  const nested = parent !== null;
  const headed = [title, icon, actions].some((part) => part != null);
  const ownHeader = headed && !parent?.header;
  const frame = !nested && cardFrameClass;
  const context = React.useMemo<CardContextValue>(
    () => ({ header: ownHeader, actions: ownHeader ? slot : null, flush }),
    [ownHeader, slot, flush],
  );

  const simple = !ownHeader && footer == null && toolbar == null && !nested;
  const body = React.useRef<HTMLDivElement>(null);
  useFocusableWhileScrolling(body, scroll && !simple);

  const content = (
    <CardContext.Provider value={context}>
      <CardContent
        loading={loading}
        loadingLabel={loadingLabel}
        error={error}
        empty={empty}
      >
        {children}
      </CardContent>
    </CardContext.Provider>
  );

  // A card with only a body keeps the old simple look: padded children.
  if (simple) {
    return (
      <Frame
        data-slot="card"
        className={cn(
          "group/card flex min-w-0 flex-col overflow-hidden text-normal text-fg",
          !flush && "gap-3 p-3",
          frame,
          className,
        )}
        {...props}
      >
        {content}
      </Frame>
    );
  }

  return (
    <Frame
      data-slot="card"
      className={cn(
        "group/card flex min-h-0 min-w-0 flex-col text-normal text-fg",
        frame,
        !nested && "overflow-hidden",
        className,
      )}
      {...props}
    >
      {ownHeader && (
        <CardHeader
          title={title}
          icon={icon}
          actions={actions}
          onTitleClick={onTitleClick}
          titleAs={titleAs}
          slotRef={setSlot}
        />
      )}
      {actions != null && parent?.header && parent.actions
        ? createPortal(actions, parent.actions)
        : null}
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
        {content}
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
