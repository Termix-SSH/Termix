import { type Icon } from "@/components/icons";

import { kit } from "@/components/kit-looks";
interface WidgetTitleProps {
  title: string | null | undefined;
  icon?: React.ReactElement<Icon>;
  fallback?: string;
}

export function WidgetTitle({ title, icon, fallback }: WidgetTitleProps) {
  const label = title || fallback;
  if (!label) return null;
  return (
    <div
      className={`flex shrink-0 items-center gap-2 px-3 py-1 ${kit.lineBottom}`}
    >
      {icon && (
        <span className="flex shrink-0 text-fg-dim [&_svg]:size-3">{icon}</span>
      )}
      <span className="truncate text-small font-strong text-fg-dim">
        {label}
      </span>
    </div>
  );
}
