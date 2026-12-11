import * as React from "react";

import { useRowLabel } from "@/components/row-label";
import { cn } from "@/lib/utils";

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    const rowLabel = useRowLabel(props);
    return (
      <textarea
        className={cn(
          "flex min-h-[80px] w-full rounded-none border border-border bg-(--field) px-2.5 py-2 text-xs shadow-xs transition-[color,box-shadow] duration-200 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 disabled:pointer-events-none",
          className,
        )}
        ref={ref}
        {...props}
        aria-labelledby={rowLabel}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
