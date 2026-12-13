import * as React from "react";

import { cn } from "@/lib/utils";
import { useInSeamlessTile } from "@/components/tile-grid/context";

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  // Inside an edge to edge tile layout the layout draws the lines.
  const tiled = useInSeamlessTile();
  return (
    <div
      data-slot="card"
      data-tile-card=""
      data-size={size}
      className={cn(
        "group/card flex flex-col gap-4 overflow-hidden rounded-none py-4 text-xs/relaxed text-card-foreground has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:gap-2 data-[size=sm]:py-3 data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-none *:[img:last-child]:rounded-none",
        !tiled && "border border-border",
        className,
      )}
      {...props}
    />
  );
}

export { Card };
