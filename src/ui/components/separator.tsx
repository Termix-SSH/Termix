import * as React from "react";
import { Separator as SeparatorPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

/** The line, inside a menu or a form. Areas get theirs from Pane. */
function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: React.ComponentProps<typeof SeparatorPrimitive.Root>) {
  return (
    <SeparatorPrimitive.Root
      data-slot="separator"
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "shrink-0 data-[orientation=horizontal]:w-full data-[orientation=horizontal]:line-t data-[orientation=vertical]:self-stretch data-[orientation=vertical]:line-l",
        className,
      )}
      {...props}
    />
  );
}

export { Separator };
