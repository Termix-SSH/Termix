import type { FileItem, SSHHost } from "./host-types";
import { type LogEntry } from "@/types/connection-log";

export interface FileManagerProps {
  initialHost?: SSHHost | null;
  initialFilePath?: string;
  tabId?: string;
  initialPath?: string;
  onClose?: () => void;
  onOpenTerminalTab?: (path?: string) => void;
  /** When false, pause keepalive while the tab stays mounted in the background. */
  isVisible?: boolean;
  /** Narrow layout for a side panel: no folder sidebar and no local pane. */
  compact?: boolean;
  /** Moves the view here whenever it changes. */
  externalPath?: { path: string; nonce: number };
  /** Called with every folder the view lands in. */
  onPathChange?: (path: string) => void;
  /** Opens the host editor from the connection screen. */
  onEditHost?: () => void;
  /** Set when this view is one side of the SFTP page. */
  link?: FilesPaneLink;
}

/** What one side of the SFTP page needs from the Files view in it. */
export interface FilesPaneState {
  hostId: number;
  /** Null until connected, and for FTP, WebDAV and SMB views. */
  sessionId: string | null;
  path: string;
  selected: FileItem[];
  uploadLocal: (localPaths: string[], folder?: FileItem) => void;
  downloadToLocal: (remotePaths: string[], localDir: string) => void;
}

export interface FilesPaneLink {
  onState: (state: FilesPaneState) => void;
  /** Rows dragged in from the other side. */
  onDropFromPane: (
    sourceSessionId: string,
    files: FileItem[],
    folder?: FileItem,
  ) => void;
  /** Name of the other side, for the "Copy to" menu items. */
  peerName?: string;
  onSend?: (files: FileItem[], move: boolean) => void;
  /** Downloads to this computer finished. */
  onLocalChanged?: () => void;
}

type ConnectionLogPayload = Omit<LogEntry, "id" | "timestamp">;

export type SSHConnectionError = Error & {
  connectionLogs?: ConnectionLogPayload[];
  /** The connect waits for the person's second factor. */
  asksForFactor?: boolean;
  requires_totp?: boolean;
  requires_browser_sign_in?: boolean;
  sessionId?: string;
  prompt?: string;
  url?: string;
  code?: string;
  label?: string;
  status?: string;
  reason?: "no_keyboard" | "auth_failed" | "timeout";
  /** With host_key_changed: no key saved for the host yet, or it differs. */
  hostKey?: "unverified" | "changed";
};

export interface CreateIntent {
  id: string;
  type: "file" | "directory";
  defaultName: string;
  currentName: string;
}

export type PendingSudoOperation =
  | { type: "delete"; files: FileItem[] }
  | { type: "navigate"; path: string }
  | { type: "download"; file: FileItem };

export interface UndoAction {
  type: "copy" | "cut" | "delete";
  description: string;
  data: {
    operation: "copy" | "cut";
    copiedFiles?: {
      originalPath: string;
      targetPath: string;
      targetName: string;
      isDirectory?: boolean;
    }[];
    deletedFiles?: { path: string; name: string }[];
    targetDirectory?: string;
  };
  timestamp: number;
}
