import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import type { LookResponse } from "@/api/look-api";
import type { AgentSignQuestion } from "../../../../../types/ssh-terminal/agent-prompts";
import type { CSSProperties } from "react";
import type { PluginApiClient, TranslateFn, SlotContribution } from "@/app-api";
import type { LogEntry } from "@/types/connection-log";
import type {
  TerminalAppearance,
  TerminalBehavior,
  TerminalUserSettings,
} from "../../../../../types/ssh-terminal/terminal-settings";
import type { ZmodemState } from "../zmodem-transfer";
import type { SessionRecording } from "@/types/session-recording/live";
import type { TerminalLink } from "@/types/ssh-terminal/terminal-link";
import type { TerminalHostConfig } from "../terminal-types";
import type { Host, TabType } from "../../types";
import type { MarkView } from "../shell/mark-view";

export type TerminalConfig = TerminalAppearance & TerminalBehavior;

/** What the tab hands the terminal, read fresh on every render. */
export interface SessionProps {
  hostConfig: TerminalHostConfig;
  /** Runs the session over this instead of SSH to a host. */
  link?: TerminalLink;
  isVisible: boolean;
  splitScreen: boolean;
  initialPath?: string;
  executeCommand?: string;
  tmuxAttachSession?: string;
  tmuxSession?: string;
  disableAutoFocus: boolean;
  isQuickConnect: boolean;
  host?: Host;
  sessionTabId?: string;
  previewTheme?: string | null;
  onClose?: () => void;
  onTitleChange?: (title: string) => void;
  onOpenFileManager?: (path?: string) => void;
  onOpenFileInEditor?: (filePath: string) => void;
  onSessionReady?: (sessionId: string) => void;
  onOpenTab?: (type: TabType) => void;
}

/** What the terminal takes from the app around it, also read fresh. */
export interface SessionEnv {
  t: TranslateFn;
  api: PluginApiClient;
  remoteApi: PluginApiClient;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  addLog: (entry: Omit<LogEntry, "id" | "timestamp">) => void;
  config: TerminalConfig;
  user: TerminalUserSettings;
  /** The host record the settings come from. */
  settingsHost: object;
  savedHosts: Host[];
  appTheme: string;
  /** Your own and community themes can change under the same id. */
  look?: LookResponse | null;
  toolButtons: SlotContribution[];
  dockIds: string[];
}

interface HostKeyPrompt {
  scenario: "new" | "changed";
  data: Record<string, unknown>;
}

export interface TmuxSessionInfo {
  name: string;
  created: number;
  lastActivity: number;
  windows: number;
  attachedClients: number;
}

export type MfaMode = "totp" | "password" | "menu" | "push";

/** Everything the React parts draw. */
export interface SessionState {
  isConnected: boolean;
  isConnecting: boolean;
  isFitted: boolean;
  /** Shown again after being hidden: the canvas stays hidden until it is redrawn. */
  isRepainting: boolean;
  connectionError: string | null;
  showDisconnected: boolean;
  reconnectAttempt: number;
  recording: SessionRecording | null;
  accessRequestTab: string | null;
  accessRequestVerify: boolean;
  mfa: {
    prompt: string;
    mode: MfaMode;
    isPassword: boolean;
    waiting: boolean;
    /** The last code was wrong. */
    retry: boolean;
  } | null;
  authDialog: "no_keyboard" | "required" | null;
  passphrase: boolean;
  askingUsername: boolean;
  browserSignIn: {
    id: string;
    label: string;
    url: string;
    code: string;
  } | null;
  /** The server holds the connection for a check in a browser. */
  browserCheck: {
    type: string;
    url: string;
    message: string;
    waiting: boolean;
  } | null;
  hostKey: HostKeyPrompt | null;
  /** Servers waiting to use the forwarded key, oldest first. */
  agentQuestions: AgentSignQuestion[];
  tmuxPicker: TmuxSessionInfo[] | null;
  isTmuxAttached: boolean;
  linkDialog: string | null;
  menuAt: { x: number; y: number } | null;
  /** The command mark pointed at or clicked. */
  mark: MarkView | null;
  showSearch: boolean;
  searchAll: boolean;
  searchQuery: string;
  searchCaseSensitive: boolean;
  searchWholeWord: boolean;
  searchRegex: boolean;
  searchResultIndex: number;
  searchResultCount: number;
  showWatch: boolean;
  customKeyOpen: boolean;
  /** 0 while the command box is closed, then counts each time it is asked for. */
  commandBox: number;
  autocomplete: {
    suggestions: string[];
    selected: number;
    position: { top: number; left: number };
  } | null;
  autosuggestion: {
    text: string;
    position: { top: number; left: number };
    style: CSSProperties;
  } | null;
  dock: { id: string; props: Record<string, unknown> } | null;
  sessionShared: boolean;
  zmodem: ZmodemState;
  uploading: boolean;
  dragOver: boolean;
}

export const INITIAL_STATE: SessionState = {
  isConnected: false,
  isConnecting: false,
  isFitted: false,
  isRepainting: false,
  connectionError: null,
  showDisconnected: false,
  reconnectAttempt: 0,
  recording: null,
  accessRequestTab: null,
  accessRequestVerify: false,
  mfa: null,
  authDialog: null,
  passphrase: false,
  askingUsername: false,
  browserSignIn: null,
  browserCheck: null,
  hostKey: null,
  agentQuestions: [],
  tmuxPicker: null,
  isTmuxAttached: false,
  linkDialog: null,
  menuAt: null,
  mark: null,
  showSearch: false,
  searchAll: false,
  searchQuery: "",
  searchCaseSensitive: false,
  searchWholeWord: false,
  searchRegex: false,
  searchResultIndex: -1,
  searchResultCount: 0,
  showWatch: false,
  customKeyOpen: false,
  commandBox: 0,
  autocomplete: null,
  autosuggestion: null,
  dock: null,
  sessionShared: false,
  zmodem: { phase: "idle" },
  uploading: false,
  dragOver: false,
};

/** Every 8 seconds, so about 5 minutes. */
export const MAX_RECONNECT_ATTEMPTS = 40;
/** A shell that ends sooner than this after connecting keeps its tab open. */
export const QUICK_EXIT_MS = 5000;
export const CONNECT_TIMEOUT_MS = 35000;
export const PING_INTERVAL_MS = 30000;
