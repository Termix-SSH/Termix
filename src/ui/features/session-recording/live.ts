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
