import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { CheckIcon, DashIcon } from "@/components/icons";

import { cn } from "@/lib/utils";

const boxClass =
  "peer inline-flex size-icon shrink-0 items-center align-middle justify-center rounded-control line-box bg-field text-accent-fg outline-none focus-visible:border-focus aria-invalid:border-error disabled:cursor-not-allowed data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=indeterminate]:border-accent data-[state=indeterminate]:bg-accent";

/** Checked boxes take the accent with its own mark color. */
function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(boxClass, className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="flex items-center justify-center [&_svg]:size-full"
      >
        {props.checked === "indeterminate" ? <DashIcon /> : <CheckIcon />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** Only the look, for a row that is the checkbox itself. */
function CheckboxMark({ checked }: { checked: boolean | "indeterminate" }) {
  return (
    <span
      aria-hidden
      data-slot="checkbox"
      data-state={
        checked === "indeterminate"
          ? "indeterminate"
          : checked
            ? "checked"
            : "unchecked"
      }
      className={cn(boxClass, "[&_svg]:size-full")}
    >
      {checked === "indeterminate" ? <DashIcon /> : checked && <CheckIcon />}
    </span>
  );
}

export { Checkbox, CheckboxMark };
