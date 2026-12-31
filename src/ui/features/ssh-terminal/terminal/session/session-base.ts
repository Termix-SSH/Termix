import type { Terminal } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import type { ConnectionDetails } from "@/types/connection-details";
import type { CustomKeybinding } from "@/types/keybindings";
import { createStore, type Store } from "./store";
import {
  INITIAL_STATE,
  type SessionEnv,
  type SessionProps,
  type SessionState,
} from "./session-types";
import type { OutputPipeline } from "./output-pipeline";
import type { ZmodemLink } from "./zmodem-link";
import type { CommandTracker } from "../command-history/command-tracker";
import { createUploadedPathInput } from "../terminal-image-path";
import type { RememberedTmuxSession } from "../tmux-reattach";
import type { FullCopy } from "../tmux-full-copy";
import type { ShellTracker } from "../shell/shell-tracker";
import type { KittyKeyboard } from "../keyboard/kitty-keyboard";
import type { HighlightLayer } from "../../look/highlight-layer";
import type { TimeColumn } from "../../look/time-column";
import type { TerminalHandle, TerminalHostConfig } from "../terminal-types";
import type {
  TerminalSessionMessage,
  TerminalSlotApi,
} from "../terminal-slots";

type Timer = ReturnType<typeof setTimeout>;

/**
 * What a session holds, for the files that each do one part of its work.
 * TerminalSession puts those parts together, so they can't import it.
 */
export abstract class SessionBase {
  readonly store: Store<SessionState> = createStore(INITIAL_STATE);
  abstract props: SessionProps;
  abstract env: SessionEnv;
  term: Terminal | null = null;
  fitAddon: FitAddon | null = null;
  element: HTMLElement | null = null;
  ws: WebSocket | null = null;
  abstract readonly handle: TerminalHandle;
  abstract readonly slotApi: TerminalSlotApi;
  abstract readonly output: OutputPipeline;
  abstract readonly tracker: CommandTracker;
  abstract readonly autocomplete: {
    clearSuggestion(): void;
    onTyped(data: string): void;
    scheduleSuggestion(): void;
    dismissList(): void;
    handleKey(event: KeyboardEvent): boolean | null;
  };
  abstract readonly search: { open(all?: boolean): void; close(): void };
  abstract readonly zmodem: ZmodemLink;
  /** What the shell says about its commands and folder. */
  shell: ShellTracker | null = null;
  /** The kitty keyboard protocol, while the terminal is open. */
  kitty: KittyKeyboard | null = null;
  highlights: HighlightLayer | null = null;
  /** The time column, only while the setting is on. */
  times: TimeColumn | null = null;
  readonly uploadedPath = createUploadedPathInput();

  // Connection flags. Each guards one of the many ways a socket can end.
  keepScrollback = false;
  sessionEnded = false;
  wasDisconnectedBySSH = false;
  shouldNotReconnect = false;
  isReconnecting = false;
  connecting = false;
  wasConnected = false;
  wasSessionExpired = false;
  disposed = false;
  /** Set by a manual disconnect or unmount; stops every automatic reconnect. */
  stopped = false;
  isAttachingSession = false;
  connectedAt = 0;
  reconnectAttempts = 0;
  attemptId = 0;
  abstract sessionId: string | null;
  abstract pendingRestoredSessionId: string | null;
  askedUsername: string | null = null;
  sessionOrigin: "local" | "remote" = "local";
  currentHostConfig: TerminalHostConfig | null = null;

  tmuxSessionName: string | null = null;
  tmuxReattach: RememberedTmuxSession | null = null;
  tmuxCopyHintShown = false;
  fullCopy: FullCopy | null = null;
  captureRequest: { id: number; selection: string } | null = null;

  reconnectTimer: Timer | null = null;
  connectTimer: Timer | null = null;
  mfaTimer: Timer | null = null;
  browserSignInTimer: Timer | null = null;
  browserCheckTimer: Timer | null = null;
  pingTimer: ReturnType<typeof setInterval> | null = null;
  notifyTimer: Timer | null = null;
  pongReceived = true;
  delayId = 0;
  readonly delayWaiters = new Map<number, (sshMs: number | null) => void>();
  readonly detailsWaiters = new Map<
    number,
    (details: ConnectionDetails | null) => void
  >();
  cwdWaiters: Array<(path: string) => void> = [];
  fillWaiters: Array<(ok: boolean) => void> = [];
  inputDisposable: { dispose(): void } | null = null;

  readonly outputListeners = new Set<(data: string) => void>();
  readonly sessionListeners = new Set<
    (message: TerminalSessionMessage) => void
  >();
  connectTimeoutHolds = 0;
  lastParticipants: TerminalSessionMessage | null = null;
  connectMessages: TerminalSessionMessage[] | null = null;
  sessionSeq = 0;

  lastCommand = "";
  outputTail = "";
  passwordInput = false;
  suppressMirror = false;
  passwordPromptShown = false;
  passwordPromptBuffer = "";

  lastSentSize: { cols: number; rows: number } | null = null;
  pendingSize: { cols: number; rows: number } | null = null;
  lastFittedSize: { cols: number; rows: number } | null = null;
  isFitting = false;
  abstract fontSize: number;
  customKeybindings: CustomKeybinding[] = [];

  abstract get state(): SessionState;
  abstract get t(): SessionEnv["t"];
  abstract set(patch: Partial<SessionState>): void;
  abstract send(message: unknown): boolean;
  abstract log(entry: Parameters<SessionEnv["addLog"]>[0]): void;
  abstract setError(error: string | null): void;
  abstract sendUserInput(data: string): void;
  abstract mirrorInput(data: string): void;
  abstract runCommand(command: string): void;
  abstract emitSessionMessage(raw: TerminalSessionMessage): void;
  abstract logTerminalActivity(): Promise<void>;
  abstract toggleDock(): void;

  abstract clearTimers(): void;
  abstract clearConnectTimer(): void;
  abstract stopPing(): void;

  abstract connectToHost(cols: number, rows: number): Promise<void>;
  abstract attemptReconnection(): void;
  abstract reconnect(): void;
  abstract reconnectAfterEnd(): void;
  abstract disconnect(): void;
  abstract endSession(): void;

  abstract loadRenderers(): void;
  abstract updateHighlights(): void;
  abstract hardRefresh(): void;
  abstract fitTerminal(): void;
  abstract performFit(requireVisible?: boolean): void;
  abstract scheduleNotify(cols: number, rows: number): void;
  abstract changeFontSize(direction: -1 | 1): void;
}
