import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";
import { useForeignOccluder } from "@/components/foreign/use-foreign-occluder";

function TooltipProvider({
  delayDuration = 400,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      {...props}
    />
  );
}

/** Brings its own provider, so a tooltip works anywhere it is rendered. */
function Tooltip({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return (
    <TooltipProvider>
      <TooltipPrimitive.Root data-slot="tooltip" {...props} />
    </TooltipProvider>
  );
}

function focusVisible(element: Element): boolean {
  try {
    return element.matches(":focus-visible");
  } catch {
    return true;
  }
}

/**
 * Opens on a keyboard visit, not when a closing menu or dialog hands focus
 * back after a click, so no tip is left over the page.
 */
function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event);
        if (!focusVisible(event.currentTarget)) event.preventDefault();
      }}
      {...props}
    />
  );
}

/** Floats, so it has the frame color, the line and the menu shadow. */
function TooltipContent({
  className,
  sideOffset = 4,
  children,
  ref,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal
      container={globalThis.document?.fullscreenElement as HTMLElement | null}
    >
      <TooltipPrimitive.Content
        ref={useForeignOccluder(ref)}
        data-slot="tooltip-content"
        data-area="float"
        sideOffset={sideOffset}
        className={cn(
          "z-50 inline-flex w-fit max-w-dialog items-center gap-2 rounded-control line-box bg-frame px-2 py-1 text-small text-fg shadow-menu",
          className,
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger };
