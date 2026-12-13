import * as React from "react";

import { cn } from "@/lib/utils";
import { useInSeamlessTile } from "@/components/tile-grid/context";

function Card({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"div"> & { size?: "default" | "sm" }) {
  // A card has the line and the content color. Inside an edge to edge tile
  // layout the layout draws the lines.
  const tiled = useInSeamlessTile();
  return (
    <div
      data-slot="card"
      data-tile-card=""
      data-size={size}
      className={cn(
        "group/card flex min-w-0 flex-col gap-3 overflow-hidden bg-content p-3 text-normal text-fg data-[size=sm]:gap-2",
        !tiled && "rounded-card line-box",
        className,
      )}
      {...props}
    />
  );
}

export { Card };
