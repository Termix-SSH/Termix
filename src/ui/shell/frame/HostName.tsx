import { ColorMark } from "@/components/color-mark";
import { CarefulMark } from "@/components/careful-mark";
import { useHostColor } from "@/sidebar/host-colors";
import { cn } from "@/lib/utils";
import type { Host } from "@/types/ui-types";

/** A host's name with its color and careful mark. */
export function HostName({
  host,
  className,
}: {
  host: Host;
  className?: string;
}) {
  const color = useHostColor(host.id);
  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-1 px-1 text-small text-fg",
        className,
      )}
    >
      <ColorMark color={color} />
      <span className="min-w-0 max-w-tab truncate">{host.name}</span>
      <CarefulMark host={host} />
    </div>
  );
}
