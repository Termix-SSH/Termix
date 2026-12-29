import type { ComponentType } from "react";
import type { ConnectionDetails } from "@/types/connection-details";
import type { HostSshOptions } from "@/app-api";

export interface ToolEntry {
  key: string;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  group: "session" | "find" | "output" | "fix" | "keys";
  run: () => void;
}

export interface TerminalHostConfig {
  id?: number;
  instanceId?: string;
  restoredSessionId?: string | null;
  name?: string;
  ip: string;
  port: number;
  username: string;
  password?: string;
  key?: string;
  keyPassword?: string;
  keyType?: string;
  authType?: string;
  credentialId?: number;
  sshOptions?: HostSshOptions | null;
  [key: string]: unknown;
}

export interface TerminalInputModes {
  applicationCursor: boolean;
  bracketedPaste: boolean;
  backspace: "normal" | "control-h";
}

/** One line of scrollback, with the rows it covers when it wraps. */
export interface TerminalBufferLine {
  text: string;
  firstRow: number;
  lastRow: number;
}

export type PasswordFillResult = "filled" | "no-prompt" | "no-password";

/** Tools that draw their own UI inside the terminal. */
export type TerminalToolView =
  "find" | "findAll" | "watch" | "sendKey" | "resetShell" | "commandBox";

export interface TerminalHandle {
  connectedSince?: () => number | undefined;
  connectionDetails?: () => Promise<ConnectionDetails | null>;
  /** Round trip from here to the host in ms, when it can be measured. */
  delay?: () => Promise<number | undefined>;
  /** False on a plain line, where there is no login or shell to help with. */
  hasShell?: () => boolean;
  extraTools?: () => ToolEntry[];
  disconnect: () => void;
  reconnect: () => void;
  reconnectIfDisconnected: () => boolean;
  isConnected: () => boolean;
  isConnecting: () => boolean;
  /** Calls back when the session connects, drops or starts connecting. */
  subscribeConnection: (listener: () => void) => () => void;
  fit: () => void;
  focus: () => void;
  /** Writes to this session only, for callers that pick their own targets. */
  sendInput: (data: string) => void;
  /** Input as if typed here, so a broadcast group gets it too. */
  typeInput: (data: string) => void;
  /** An on-screen key, sent the way the program asked for keys. */
  typeKey?: (data: string) => void;
  /** Input from a broadcast group. Kept in history, never sent on again. */
  injectInput: (data: string) => void;
  subscribeOutput: (listener: (data: string) => void) => () => void;
  /** Pass mirror for a paste the user made here, which a group should get too. */
  paste: (text: string, options?: { mirror?: boolean }) => void;
  notifyResize: () => void;
  refresh: () => void;
  getApplicationCursorKeysMode: () => boolean;
  getInputModes: () => TerminalInputModes;
  isAtPasswordPrompt: () => boolean;
  /** Answers a password prompt with this host's saved password. */
  fillPassword: () => Promise<PasswordFillResult>;
  readBufferLines: () => TerminalBufferLine[];
  getSelection: () => string;
  revealLines: (firstRow: number, lastRow: number) => void;
  clearScrollback: () => void;
  resetDisplay: () => void;
  openTool: (view: TerminalToolView) => void;
  getShareTarget: () => unknown;
  /** Opens a "terminal.sidePanel" contribution, like the toolbar's API. */
  openSidePanel: (panelId: string, props?: Record<string, unknown>) => void;
  openFileManager: () => void;
  getCwd: () => Promise<string | null>;
  /** The folder the shell went to, when it says so and waits there. */
  shellFolder?: () => string | null;
  /** The folder a copy of this terminal should open in. */
  movedTo?: () => Promise<string | null>;
  /** The folder a saved workspace opens this terminal in. */
  folderToSave?: () => Promise<string | null>;
  /** The shell marks its commands. */
  hasCommands?: () => boolean;
  /** False when no command is marked. */
  jumpToCommand?: (direction: -1 | 1) => boolean;
  /** What the last command printed. Null when no command is marked. */
  lastOutput?: () => string | null;
}
