import type { ComponentType } from "react";
import type { SessionRecording } from "../session-recording/live.js";

/** What a link tells the terminal while it is open. */
export interface TerminalLinkEvents {
  onOpen: () => void;
  onData: (text: string) => void;
  /** Whether the server records it. Can come before it is open. */
  onRecording: (recording: SessionRecording) => void;
  /** It never opened, or it dropped. The message says why. */
  onClose: (message: string) => void;
}

export interface TerminalLinkConnection {
  write: (data: string) => void;
  /** The screen has a new size. A plain line has no use for it. */
  resize?: (cols: number, rows: number) => void;
  /** Starts or stops recording by hand. */
  setRecording?: (on: boolean) => void;
  close: () => void;
}

/**
 * A line the built-in terminal runs over instead of an SSH host, such as a
 * serial port. It has no login, no files and no shell of its own.
 */
export interface TerminalLink {
  /** Shown under the name while connecting and in the error view. */
  detail: string;
  /** Called again for every reconnect, right from the click. */
  open: (
    events: TerminalLinkEvents,
    size: { cols: number; rows: number },
  ) => TerminalLinkConnection;
  /** Extra entries for the terminal's tools menu. */
  tools?: () => Array<{
    key: string;
    label: string;
    icon?: ComponentType<{ className?: string }>;
    run: () => void;
  }>;
}
