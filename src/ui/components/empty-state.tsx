import type { ComponentType } from "react";
import { useAreaPreferences } from "@/contexts/UiPreferencesContext";
import { cn } from "@/lib/utils";

/**
 * Nothing to show yet. One line saying so, and when guided, a hint and the
 * one action that fills it.
 *
 * The `hint` and `action` only render at "guided" verbosity, which the Simple
 * preset turns on.
 */
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
  className,
}: {
  icon?: ComponentType<{ className?: string }>;
  title: string;
  /** Guidance shown only at "guided" verbosity. */
  hint?: string;
  /** Primary call to action, also guided only. */
  action?: React.ReactNode;
  className?: string;
}) {
  const { emptyStateVerbosity } = useAreaPreferences("chrome");
  const guided = emptyStateVerbosity === "guided";

  return (
    <div
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center justify-center gap-2 p-6 text-center",
        className,
      )}
    >
      {Icon && <Icon className="size-icon shrink-0 text-fg-dim" />}
      <span className="text-normal text-fg">{title}</span>
      {guided && hint && (
        <span className="max-w-form-width text-normal text-fg-dim">{hint}</span>
      )}
      {guided && action}
    </div>
  );
}
