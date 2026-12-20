import type { FileItem, SSHHost } from "./host-types";
import { type LogEntry } from "@/types/connection-log";

export interface FileManagerProps {
  initialHost?: SSHHost | null;
  initialFilePath?: string;
  onOpenFileTab?: (file: FileItem) => void;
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
}

type ConnectionLogPayload = Omit<LogEntry, "id" | "timestamp">;

export type SSHConnectionError = Error & {
  connectionLogs?: ConnectionLogPayload[];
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
    }[];
    deletedFiles?: { path: string; name: string }[];
    targetDirectory?: string;
  };
  timestamp: number;
}
