import * as React from "react";

import { useRowLabel } from "@/components/row-label";
import { fieldClass, fieldHeightClass } from "@/components/control-styles";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  const rowLabel = useRowLabel(props);
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldClass,
        fieldHeightClass,
        "file:mr-2 file:h-full file:bg-hover file:text-fg",
        type === "number" && "number-plain",
        className,
      )}
      {...props}
      aria-labelledby={rowLabel}
    />
  );
}

export { Input };
