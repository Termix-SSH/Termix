import * as React from "react";

import { useRowLabel } from "@/components/row-label";
import { fieldClass } from "@/components/control-styles";
import { cn } from "@/lib/utils";

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, rows = 4, ...props }, ref) => {
    const rowLabel = useRowLabel(props);
    return (
      <textarea
        rows={rows}
        className={cn(fieldClass, "py-1", className)}
        ref={ref}
        {...props}
        aria-labelledby={rowLabel}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
