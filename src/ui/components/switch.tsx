import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";

import { useRowLabel } from "@/components/row-label";
import { cn } from "@/lib/utils";

/** On is the accent with the knob at the right. It flips at once. */
function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  const rowLabel = useRowLabel(props);
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-icon w-control shrink-0 cursor-pointer items-center align-middle rounded-pill line-box bg-hover outline-none focus-visible:border-focus disabled:cursor-not-allowed data-[state=checked]:border-accent data-[state=checked]:bg-accent",
        className,
      )}
      {...props}
      aria-labelledby={rowLabel}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block aspect-square h-full scale-75 rounded-pill bg-fg-dim data-[state=checked]:ml-auto data-[state=checked]:bg-accent-fg"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
