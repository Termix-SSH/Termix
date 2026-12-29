import * as React from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeftIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { ActionRow, Pane } from "@/components/pane";
import { cn } from "@/lib/utils";
import { useSubPage } from "@/components/use-sub-page";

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
        <span className="min-w-0 shrink-100 truncate text-small text-fg-dim has-data-[slot=badge]:shrink-0">
          {status}
        </span>
      )}
      {children}
    </ActionRow>
  );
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
          // Relative, so hidden inputs scroll with it and don't stretch the page.
          "relative flex min-h-0 flex-1 flex-col",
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
