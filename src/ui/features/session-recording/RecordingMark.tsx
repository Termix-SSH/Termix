import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/badge";
import { StatusDot } from "@/components/status";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToolStatusOutlet } from "@/shell/frame/ToolStatus";
import type { SessionRecording } from "@/types/session-recording/live";

/**
 * Tells the person in a session that it is recorded. It sits in the bottom
 * bar, or over the session where there is no bar: on a phone, in a split
 * pane that is not in front, in full screen, or with the bar turned off.
 */
export function RecordingMark({
  recording,
  tabId,
  barHidden = false,
}: {
  recording: SessionRecording | null | undefined;
  tabId?: string;
  barHidden?: boolean;
}) {
  const { t } = useTranslation();
  const bar = useToolStatusOutlet(tabId);
  const isMobile = useIsMobile();
  if (!recording || !(recording.active || recording.cutShort)) return null;
  const text = t(
    recording.active
      ? "features.session-recording.live.on"
      : "features.session-recording.live.stopped",
  );
  const inside = (
    <>
      <StatusDot tone={recording.active ? "bad" : "warn"} />
      {/* A phone has no room to spare over a session. */}
      {isMobile ? <span className="sr-only">{text}</span> : text}
    </>
  );
  return bar && !barHidden ? (
    createPortal(
      <span role="status" className="flex items-center gap-1">
        {inside}
      </span>,
      bar,
    )
  ) : (
    <Badge
      role="status"
      className="pointer-events-none absolute top-2 right-2 z-30"
    >
      {inside}
    </Badge>
  );
}
