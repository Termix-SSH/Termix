import type {
  SerialErrorCode,
  SerialLineSettings,
} from "@/types/serial/settings";

/** Why a session did not open or ended, as a key under "errors". */
export type SerialFailure =
  | SerialErrorCode
  /** The port went away under a running session. */
  | "unplugged"
  /** The browser's port picker was closed without a choice. */
  | "noPort"
  /** The desktop app's own backend did not answer. */
  | "noBackend";

export interface SerialDeviceEvents {
  onOpen: () => void;
  onData: (bytes: Uint8Array) => void;
  onClose: (reason: SerialFailure) => void;
  /** Something failed but the port is still open. */
  onWarning: (reason: SerialFailure) => void;
}

export interface SerialConnection {
  write: (bytes: Uint8Array) => void;
  sendBreak: () => void;
  close: () => void;
}

/** One port, opened again for every reconnect. */
export interface SerialDevice {
  /** The system's name for the port. Empty in a browser, which hides it. */
  name: string;
  open: (
    line: SerialLineSettings,
    events: SerialDeviceEvents,
  ) => SerialConnection;
}
