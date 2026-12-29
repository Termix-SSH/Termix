/** Where the sound of an RDP session plays. */
export type RdpSound = "here" | "server" | "off";

/**
 * "disable-audio" says whether sound comes to Termix, for every app version.
 * This one only counts next to it: the server then plays the sound itself.
 */
export const SERVER_AUDIO = "server-audio";
const DISABLE_AUDIO = "disable-audio";

const isOn = (value: unknown) => String(value) === "true";

/** Null when the settings leave it open. */
export function readSound(settings: Record<string, unknown>): RdpSound | null {
  const disabled = settings[DISABLE_AUDIO];
  if (disabled === undefined || disabled === null) return null;
  if (disabled === "" || disabled === "auto") return null;
  if (!isOn(disabled)) return "here";
  return isOn(settings[SERVER_AUDIO]) ? "server" : "off";
}

/** The settings for a choice. Undefined clears what was there. */
export function soundSettings(
  sound: RdpSound | null,
): Record<string, boolean | undefined> {
  return {
    [DISABLE_AUDIO]: sound === null ? undefined : sound !== "here",
    [SERVER_AUDIO]: sound === "server" ? true : undefined,
  };
}

/** The other settings with this choice in place of theirs. */
export function withSound(
  settings: Record<string, unknown>,
  sound: RdpSound | null,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries({ ...settings, ...soundSettings(sound) }).filter(
      ([, value]) => value !== undefined,
    ),
  );
}

/** By the numbers a .rdp file has under audiomode. */
export const AUDIO_MODES: readonly RdpSound[] = ["here", "server", "off"];
