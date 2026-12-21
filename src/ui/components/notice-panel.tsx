import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A block that explains why a view has nothing to show yet and what to do,
 * like "Samba is not installed" with an Install button. Unlike EmptyState the
 * action always shows.
 */
export function NoticePanel({
  icon: Icon,
  title,
  children,
  action,
  tone = "default",
  className,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  tone?: "default" | "warning" | "destructive";
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-start gap-2 px-4 py-4", className)}>
      {Icon && (
        <Icon
          className={cn(
            "size-icon text-fg-dim",
            tone === "warning" && "text-warn",
            tone === "destructive" && "text-error",
          )}
        />
      )}
      <p className="text-normal font-strong">{title}</p>
      {children && <div className="text-small text-fg-dim">{children}</div>}
      {action && <div className="mt-1 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}
