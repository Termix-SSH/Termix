import type { LucideIcon } from "lucide-react";

interface WidgetTitleProps {
  title: string | null | undefined;
  icon?: React.ReactElement<LucideIcon>;
  fallback?: string;
}

export function WidgetTitle({ title, icon, fallback }: WidgetTitleProps) {
  const label = title || fallback;
  if (!label) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1">
      {icon && (
        <span className="flex shrink-0 text-fg-dim [&_svg]:size-3">{icon}</span>
      )}
      <span className="truncate text-small font-strong text-fg-dim">
        {label}
      </span>
    </div>
  );
}
