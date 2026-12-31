import { createPortal } from "react-dom";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useToolStatusOutlet } from "@/shell/frame/tool-status-outlet";

/**
 * A short state of a live session. It sits in the bottom bar, or over the
 * session where there is no bar: on a phone, in a split pane that is not in
 * front, in full screen, or with the bar turned off.
 */
export function SessionMark({
  text,
  mark,
  tabId,
  barHidden = false,
  below = false,
  onClick,
}: {
  text: string;
  /** A dot or an icon before the text. */
  mark: React.ReactNode;
  tabId?: string;
  barHidden?: boolean;
  /** Over the session it goes under another mark, never over its text. */
  below?: boolean;
  onClick?: () => void;
}) {
  const bar = useToolStatusOutlet(tabId);
  const isMobile = useIsMobile();
  const inside = (
    <>
      {mark}
      {/* A phone has no room to spare over a session. */}
      {isMobile ? <span className="sr-only">{text}</span> : text}
    </>
  );
  if (bar && !barHidden) {
    return createPortal(
      onClick ? (
        <Button variant="ghost" size="sm" onClick={onClick}>
          {inside}
        </Button>
      ) : (
        <span role="status" className="flex items-center gap-1">
          {inside}
        </span>
      ),
      bar,
    );
  }
  const place = cn("absolute inset-e-2 z-30", below ? "top-tool-row" : "top-2");
  return onClick ? (
    <Badge asChild className={cn(place, "cursor-pointer hover:text-fg")}>
      <button type="button" onClick={onClick}>
        {inside}
      </button>
    </Badge>
  ) : (
    <Badge role="status" className={cn(place, "pointer-events-none")}>
      {inside}
    </Badge>
  );
}
