import { useTranslation } from "react-i18next";
import * as React from "react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { XIcon } from "@/components/icons";

import { cn } from "@/lib/utils";
import { IconButton } from "@/components/button";
import { useForeignOccluder } from "@/components/foreign/use-foreign-occluder";

// The last thing focused outside menus and dialogs: what a dialog came from,
// also when a menu that is gone by now opened it.
let lastOutside: HTMLElement | null = null;
document.addEventListener(
  "focusin",
  (event) => {
    const target = event.target as HTMLElement;
    if (!target.closest("[role=menu], [data-slot=dialog-content]"))
      lastOutside = target;
  },
  true,
);

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({
  className,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      ref={useForeignOccluder(ref)}
      data-slot="dialog-overlay"
      className={cn("fixed inset-0 isolate z-50 bg-overlay", className)}
      {...props}
    />
  );
}

/**
 * A small dialog: frame color, the line, the dialog shadow, at most the
 * dialog width. It opens and closes at once. Keep it for short questions;
 * longer work belongs in a pane.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  ref,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
}) {
  const { t } = useTranslation();
  // Radix only hands focus back to a DialogTrigger, and most dialogs here
  // open from state.
  const opener = React.useRef<HTMLElement | null>(null);
  const occluder = useForeignOccluder(ref);
  const content = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (node) opener.current = lastOutside;
      occluder(node);
    },
    [occluder],
  );

  return (
    <DialogPortal>
      <DialogOverlay />
      <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
        <DialogPrimitive.Content
          ref={content}
          data-slot="dialog-content"
          data-area="float"
          className={cn(
            "pointer-events-auto relative flex max-h-full w-dialog max-w-full flex-col gap-4 overflow-auto rounded-card line-box bg-frame p-4 text-normal text-fg shadow-dialog outline-none",
            className,
          )}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            const back = opener.current;
            if (event.defaultPrevented || !back?.isConnected) return;
            event.preventDefault();
            back.focus({ preventScroll: true });
          }}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close data-slot="dialog-close" asChild>
              <IconButton
                label={t("common.close")}
                className="absolute top-2 inset-e-2"
              >
                <XIcon />
              </IconButton>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </div>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1 pe-6 text-start", className)}
      {...props}
    />
  );
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-medium font-strong text-fg", className)}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-normal text-fg-dim", className)}
      {...props}
    />
  );
}

/** Buttons at the bottom right, main button last. */
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-wrap items-center justify-end gap-2", className)}
      {...props}
    />
  );
}

const DialogClose = DialogPrimitive.Close;

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
};
