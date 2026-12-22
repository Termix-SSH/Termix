import {
  DEFAULT_LINE_SETTINGS,
  readLineSettings,
  type SerialLineSettings,
} from "@/types/serial/settings";

/** What Enter sends to the device. */
export const LINE_ENDINGS = ["cr", "lf", "crlf"] as const;
export type LineEnding = (typeof LINE_ENDINGS)[number];

/** How the terminal treats typed text. Changed while the session runs. */
export interface TypingSettings {
  lineEnding: LineEnding;
  /** Shows typed text here, for devices that do not echo it back. */
  localEcho: boolean;
}

export const COMMON_SPEEDS = [
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600,
] as const;

interface RememberedSettings extends TypingSettings {
  line: SerialLineSettings;
  /** The last port of the desktop app. A browser never names its ports. */
  path: string;
}

const STORAGE_KEY = "termix_serial_last";

/** The settings of the last session on this device. */
export function readRemembered(): RememberedSettings {
  let saved: Partial<RememberedSettings> = {};
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (value && typeof value === "object") saved = value;
  } catch {
    // Storage off or damaged: start with the defaults.
  }
  return {
    line: readLineSettings(saved.line ?? {}) ?? DEFAULT_LINE_SETTINGS,
    path: typeof saved.path === "string" ? saved.path : "",
    lineEnding: LINE_ENDINGS.find((e) => e === saved.lineEnding) ?? "cr",
    localEcho: saved.localEcho === true,
  };
}

export function remember(changes: Partial<RememberedSettings>): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...readRemembered(), ...changes }),
    );
  } catch {
    // Private mode or storage off.
  }
}
