import { toast } from "sonner";
import { DeviceCameraVideoIcon } from "@/components/icons";
import i18n from "@/i18n/i18n";
import type { SessionRecording } from "@/types/session-recording/live";

/** Reads a {type:"recording"} message from a session's socket. */
export function readRecording(message: object): SessionRecording {
  const { active, required, cutShort } = message as Record<string, unknown>;
  return {
    active: active !== false,
    required: required === true,
    ...(typeof cutShort === "string" ? { cutShort } : {}),
  };
}

export const refusedText = () =>
  i18n.t("features.session-recording.live.refused");

/**
 * What to show when a session was refused because it has to be recorded and
 * can't be. Null for every other message. Trying again changes nothing.
 */
export function recordingRefusal(message: object): string | null {
  return (message as { code?: unknown }).code === "RECORDING_REQUIRED"
    ? refusedText()
    : null;
}

/** Starts or stops recording a session, for its tools and its menu. */
export function recordControl(
  recording: SessionRecording | null | undefined,
  setOn: (on: boolean) => void,
) {
  const active = !!recording?.active;
  const forced = active && !!recording?.required;
  const word = forced ? "required" : active ? "stop" : "start";
  return {
    icon: DeviceCameraVideoIcon,
    label: i18n.t(`features.session-recording.live.${word}`),
    run: () => {
      if (forced) {
        toast.info(i18n.t("features.session-recording.live.requiredHint"));
      } else {
        setOn(!active);
      }
    },
  };
}
