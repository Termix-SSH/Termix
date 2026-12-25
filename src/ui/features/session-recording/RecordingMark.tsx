import { useTranslation } from "react-i18next";
import { StatusDot } from "@/components/status";
import { SessionMark } from "@/shell/frame/SessionMark";
import type { SessionRecording } from "@/types/session-recording/live";

/** Tells the person in a session that it is recorded. */
export function RecordingMark({
  recording,
  tabId,
  barHidden,
}: {
  recording: SessionRecording | null | undefined;
  tabId?: string;
  barHidden?: boolean;
}) {
  const { t } = useTranslation();
  if (!recording || !(recording.active || recording.cutShort)) return null;
  return (
    <SessionMark
      tabId={tabId}
      barHidden={barHidden}
      mark={<StatusDot tone={recording.active ? "bad" : "warn"} />}
      text={t(
        recording.active
          ? "features.session-recording.live.on"
          : "features.session-recording.live.stopped",
      )}
    />
  );
}
