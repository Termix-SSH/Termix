/** How a serial line is set up, shared by the page and the desktop backend. */

export const DATA_BITS = [8, 7, 6, 5] as const;
export const STOP_BITS = [1, 2] as const;
export const PARITIES = ["none", "even", "odd"] as const;
export const FLOW_CONTROLS = ["none", "hardware", "software"] as const;

export interface SerialLineSettings {
  baudRate: number;
  dataBits: (typeof DATA_BITS)[number];
  stopBits: (typeof STOP_BITS)[number];
  parity: (typeof PARITIES)[number];
  flowControl: (typeof FLOW_CONTROLS)[number];
}

export const MAX_BAUD_RATE = 12_000_000;

export const DEFAULT_LINE_SETTINGS: SerialLineSettings = {
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: "none",
  flowControl: "none",
};

export function isBaudRate(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_BAUD_RATE
  );
}

/** The settings, or null when any of them is not one a port can take. */
export function readLineSettings(value: unknown): SerialLineSettings | null {
  if (!value || typeof value !== "object") return null;
  const raw = { ...DEFAULT_LINE_SETTINGS, ...value } as Record<string, unknown>;
  const known = (list: readonly unknown[], item: unknown) =>
    list.includes(item);
  if (
    !isBaudRate(raw.baudRate) ||
    !known(DATA_BITS, raw.dataBits) ||
    !known(STOP_BITS, raw.stopBits) ||
    !known(PARITIES, raw.parity) ||
    !known(FLOW_CONTROLS, raw.flowControl)
  ) {
    return null;
  }
  return {
    baudRate: raw.baudRate,
    dataBits: raw.dataBits,
    stopBits: raw.stopBits,
    parity: raw.parity,
    flowControl: raw.flowControl,
  } as SerialLineSettings;
}

/** "9600 8N1", the way serial settings are usually written. */
export function describeLine(line: SerialLineSettings): string {
  return `${line.baudRate} ${line.dataBits}${line.parity[0].toUpperCase()}${line.stopBits}`;
}

export interface SerialPortEntry {
  path: string;
  /** The maker or model, when the system knows it. */
  name?: string;
}

/** Why the desktop backend refused or lost a port. The page has the words. */
export type SerialErrorCode =
  | "desktopOnly"
  | "badSettings"
  | "listFailed"
  | "notFound"
  | "inUse"
  | "noAccess"
  | "openFailed"
  | "writeFailed"
  | "breakFailed";
