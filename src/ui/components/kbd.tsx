import * as React from "react";
import { cn } from "@/lib/utils";

type KbdProps = React.HTMLAttributes<HTMLElement>;

/** One key, drawn like a small control with the mono font. */
const Kbd = React.forwardRef<HTMLElement, KbdProps>(
  ({ className, ...props }, ref) => {
    return (
      <kbd
        ref={ref}
        className={cn(
          "pointer-events-none inline-flex select-none items-center gap-1 rounded-control line-box bg-content px-1 font-mono text-small text-fg-dim",
          className,
        )}
        {...props}
      />
    );
  },
);
Kbd.displayName = "Kbd";

const KbdKey = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => (
  <span className={className} {...props} />
);
KbdKey.displayName = "KbdKey";

const KbdSeparator = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement>) => (
  <span className={cn("text-fg-dim", className)} {...props}>
    +
  </span>
);
KbdSeparator.displayName = "KbdSeparator";

/**
 * A shortcut next to what it does, like "Ctrl + Shift + P". Keys are given
 * as a list; the plus signs are drawn between them.
 */
function KeyHint({
  keys,
  label,
  className,
}: {
  keys: string[];
  /** What the shortcut does, shown before the keys. */
  label?: string;
  className?: string;
}) {
  return (
    <span
      data-slot="key-hint"
      className={cn(
        "inline-flex items-center gap-1 text-small text-fg-dim",
        className,
      )}
    >
      {label && <span className="me-1">{label}</span>}
      {/* Keys are read left to right in every language. */}
      <span dir="ltr" className="inline-flex items-center gap-1">
        {keys.map((key, index) => (
          <React.Fragment key={`${key}-${index}`}>
            {index > 0 && <KbdSeparator />}
            <Kbd>{key}</Kbd>
          </React.Fragment>
        ))}
      </span>
    </span>
  );
}

export { Kbd, KbdKey, KbdSeparator, KeyHint };
