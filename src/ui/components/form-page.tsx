import * as React from "react";
import { ActionRow, Pane } from "@/components/pane";
import { useBrowserBack } from "@/components/use-sub-page";
import { cn } from "@/lib/utils";

/**
 * The action row on top of a form page: the main button first, then the
 * other buttons, then a status line, and Cancel at the right.
 */
export function FormActionRow({
  title,
  actions,
  status,
  end,
  className,
}: {
  /** What the form edits, for a form opened inside a tab that names a list. */
  title?: React.ReactNode;
  /** Main button first, then the others. */
  actions?: React.ReactNode;
  /** A short line after the buttons, like a test result or an error count. */
  status?: React.ReactNode;
  /** At the right, usually Cancel. */
  end?: React.ReactNode;
  className?: string;
}) {
  return (
    <ActionRow
      data-slot="form-action-row"
      // On a phone it wraps, so no button is out of sight, and the status gets
      // its own line.
      className={cn(
        "max-sm:h-auto max-sm:min-h-action-row max-sm:flex-wrap max-sm:py-1",
        className,
      )}
      end={end}
    >
      {title && (
        <h2 className="min-w-0 truncate px-1 text-normal font-strong text-fg max-sm:flex-1 max-sm:basis-0">
          {title}
        </h2>
      )}
      {actions}
      {status && (
        <div className="flex min-w-0 items-center gap-2 ps-1 max-sm:order-last max-sm:basis-full max-sm:pb-1">
          {status}
        </div>
      )}
    </ActionRow>
  );
}

/**
 * A form that fills its tab: the action row on top, then the section cards
 * in a scrolling body. Host, credential and tunnel forms use it, so they
 * look and work the same. As a sub page, Escape and browser back cancel.
 */
export function FormPage({
  title,
  actions,
  status,
  end,
  onCancel,
  subPage = false,
  className,
  children,
}: {
  title?: React.ReactNode;
  actions?: React.ReactNode;
  status?: React.ReactNode;
  end?: React.ReactNode;
  onCancel?: () => void;
  /** Opened over a list in the same tab: browser back closes it too. */
  subPage?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  useBrowserBack(subPage && !!onCancel, () => onCancel?.());
  return (
    <div
      data-slot="form-page"
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col", className)}
      onKeyDown={(event) => {
        if (
          !subPage ||
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !onCancel
        )
          return;
        event.stopPropagation();
        onCancel();
      }}
    >
      <FormActionRow
        title={title}
        actions={actions}
        status={status}
        end={end}
      />
      <Pane edge="top" className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3 p-3">{children}</div>
      </Pane>
    </div>
  );
}
