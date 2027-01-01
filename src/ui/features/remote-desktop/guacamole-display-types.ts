/** The public shape of GuacamoleDisplay: its handle and props. */
import type Guacamole from "guacamole-common-js";
import type { GatewayQuestion } from "./gateway-question";
import type { SessionRecording } from "@/types/session-recording/live";
import type { ConnectionStage } from "@/types/connection-log";
import type { GuacamoleConnectionConfig } from "./guacamole-display-socket.ts";
import type { RustdeskDisplays } from "./rustdesk-video";
import type { ReadCopied } from "./copied-files.ts";
import type { LocalPaste } from "./local-paste.ts";
import type { MonitorWindows } from "./monitor-windows.ts";
import type { SessionMicrophone } from "./session-microphone.ts";
import type { CopiedFiles } from "./session-clipboard.ts";

export interface GuacamoleDisplayHandle {
  disconnect: () => void;
  isConnected: () => boolean;
  sendKey: (keysym: number, pressed: boolean) => void;
  sendMouse: (x: number, y: number, buttonMask: number) => void;
  setClipboard: (data: string) => void;
  paste: (paste: string | LocalPaste) => void;
  /** Reads files that were copied in the session. */
  readCopied: (copied: CopiedFiles) => ReadCopied;
  getFilesystem: () => Guacamole.Object | null;
  /** The current picture at the session's own size, without the pointer. */
  picture: () => HTMLCanvasElement | null;
  uploadFile: (file: File) => Promise<void>;
  zoomIn: () => number;
  zoomOut: () => number;
  resetZoom: () => number;
  /** Focuses the hidden textarea so a phone can show its software keyboard. */
  openSoftKeyboard: () => void;
  closeSoftKeyboard: () => void;
  isSoftKeyboardOpen: () => boolean;
  /** Asks the server to drop or pass this session's input again. */
  setViewOnly: (on: boolean) => void;
  /** Shows another monitor of a RustDesk device. */
  selectDisplay: (index: number) => void;
}

export type GuacamoleTouchMode = "touchscreen" | "touchpad";

export interface GuacamoleDisplayProps {
  connectionConfig: GuacamoleConnectionConfig;
  isVisible: boolean;
  touchMode?: GuacamoleTouchMode | null;
  allowUpload?: boolean;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onError?: (error: string) => void;
  onFilesystem?: (filesystem: Guacamole.Object | null) => void;
  /** The server's view only state for this session. */
  onViewOnlyChange?: (on: boolean) => void;
  /** Whether the server records this session. */
  onRecording?: (recording: SessionRecording) => void;
  /** The RD Gateway needs a yes from the person before it goes on. */
  onGatewayQuestion?: (question: GatewayQuestion) => void;
  /** The monitors a RustDesk device has. */
  onDisplays?: (displays: RustdeskDisplays) => void;
  /** The extra windows this session can use as monitors. */
  monitors?: MonitorWindows;
  /** This computer's microphone, for a session that may use it. */
  microphone?: SessionMicrophone;
  /** Files copied in the session, null once they are gone. */
  onCopiedFiles?: (copied: CopiedFiles | null) => void;
  onDropFiles?: (files: File[]) => void;
  onDropUnavailable?: () => void;
  onStageChange?: (stage: ConnectionStage) => void;
  onZoomChange?: (zoom: number) => void;
  /** The tunnel died after the session was up, or stayed silent after the page came back. `failure` is what the server said. */
  onLost?: (failure?: string) => void;
  /** This is someone else's session, watched or also controlled. */
  viewer?: "watch" | "control";
}
