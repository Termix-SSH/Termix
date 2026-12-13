import * as React from "react";
import { Slot } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * A small pill: the line, the content color, small text. A state shows in
 * the text color only, never as a filled background.
 */
const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-pill line-box bg-content px-2 text-small leading-normal [&>svg]:pointer-events-none [&>svg]:size-icon",
  {
    variants: {
      variant: {
        neutral: "text-fg-dim",
        accent: "text-link",
        ok: "text-ok",
        warn: "text-warn",
        error: "text-error",
        // Older names.
        default: "text-fg",
        secondary: "text-fg-dim",
        outline: "text-fg",
        destructive: "text-error",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge };
