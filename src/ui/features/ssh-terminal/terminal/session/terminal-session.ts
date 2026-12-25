import type { Terminal } from "@xterm/xterm";
import type { ConnectionDetails } from "@/types/connection-details";
import type { FitAddon } from "@xterm/addon-fit";
import { createStore, type Store } from "./store";
import {
  INITIAL_STATE,
  type SessionEnv,
  type SessionProps,
  type SessionState,
} from "./session-types";
import { OutputPipeline } from "./output-pipeline";
import { createSessionHandle, createSlotApi } from "./session-handle";
import { Autocomplete } from "./autocomplete";
import { TerminalSearch } from "./search";
import { ZmodemLink } from "./zmodem-link";
import { openTerminal } from "./open-terminal";
import { CommandTracker } from "../command-history/command-tracker";
import {
  getCommandHistory,
  saveCommandToHistory,
  subscribeCommandHistory,
} from "../../terminal-api";
import { createUploadedPathInput } from "../terminal-image-path";
import { getNextTerminalFontSize } from "../../look/terminal-font-zoom";
import { DEFAULT_TERMINAL_CONFIG } from "../../look/terminal-themes";
import { saveFontSize } from "../font-size-storage";
import { repaintTerminal } from "../../look/terminal-global-styles";
import {
  applyTerminalOptions,
  fontSizeKey,
  readFontSizeOverride,
} from "./terminal-options";
import * as connection from "./connection";
import type { RememberedTmuxSession } from "../tmux-reattach";
import type { FullCopy } from "../tmux-full-copy";
import type { ShellTracker } from "../shell/shell-tracker";
import type { KittyKeyboard } from "../keyboard/kitty-keyboard";
import type { HighlightLayer } from "../../look/highlight-layer";
import { activeHighlightRules } from "../../../../../types/ssh-terminal/terminal-settings";
import { watchHighlights } from "../../terminal-tools/watch/watch-store";
import type { TerminalHandle, TerminalHostConfig } from "../terminal-types";
import type {
  TerminalSessionMessage,
  TerminalSlotApi,
} from "../terminal-slots";
import { mirrorTypedInput } from "../../terminal-tools/broadcast/broadcast-store";
import { noteWatchInput } from "../../terminal-tools/watch/watch-store";
import { logActivity } from "@/app-api";
import type { CustomKeybinding } from "@/types/keybindings";

type Timer = ReturnType<typeof setTimeout>;
/** Longest the canvas stays hidden while it waits for its redraw. */
const REPAINT_WAIT_MS = 250;

/**
 * One terminal: the xterm instance, its socket to the server and everything
 * that keeps them in step. No React in here, so the session lives on while
 * its view re-renders, moves to another pane or sits in a hidden tab.
 */
export class TerminalSession {
  readonly store: Store<SessionState> = createStore(INITIAL_STATE);
  props: SessionProps;
  env: SessionEnv;
  term: Terminal | null = null;
  fitAddon: FitAddon | null = null;
  element: HTMLElement | null = null;
  ws: WebSocket | null = null;
  readonly handle: TerminalHandle;
  readonly slotApi: TerminalSlotApi;
  readonly output: OutputPipeline;
  readonly tracker: CommandTracker;
  readonly autocomplete: Autocomplete;
  readonly search: TerminalSearch;
  readonly zmodem: ZmodemLink;
  /** What the shell says about its commands and folder. */
  shell: ShellTracker | null = null;
  /** The kitty keyboard protocol, while the terminal is open. */
  kitty: KittyKeyboard | null = null;
  highlights: HighlightLayer | null = null;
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
  sessionId: string | null;
  pendingRestoredSessionId: string | null;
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
  fontSize: number;
  customKeybindings: CustomKeybinding[] = [];
  private activityLogged = false;
  private activityLogging = false;
  private teardown: Array<() => void> = [];
  private autoConnectQueued = false;

  constructor(props: SessionProps, env: SessionEnv) {
    this.props = props;
    this.env = env;
    this.sessionId = null;
    this.pendingRestoredSessionId = props.hostConfig.restoredSessionId ?? null;
    this.fontSize = readFontSizeOverride(this) ?? env.config.fontSize;
    this.output = new OutputPipeline(() => this.env.config);
    this.tracker = new CommandTracker({
      enabled: () => this.historyEnabled(),
      hostId: () => this.props.hostConfig.id,
      save: (hostId, command) =>
        saveCommandToHistory(this.env.api, hostId, command),
      onLineSubmitted: (line) => {
        this.lastCommand = line;
      },
      isPasswordInput: () => this.passwordInput,
      isFullScreen: () => this.output.alternateScreen,
      readsScreen: () => this.shell?.typed.known === true,
      onCommandSaved: (command) => this.autocomplete.remember(command),
    });
    this.autocomplete = new Autocomplete(this);
    this.search = new TerminalSearch(this);
    this.zmodem = new ZmodemLink((zmodem) => this.set({ zmodem }));
    this.handle = createSessionHandle(this);
    this.slotApi = createSlotApi(this);
    let prev = this.store.get();
    this.store.subscribe(() => {
      const next = this.store.get();
      if (
        next.isConnected !== prev.isConnected ||
        next.isConnecting !== prev.isConnecting
      ) {
        this.queueAutoConnect();
        if (next.isConnecting !== prev.isConnecting) this.onVisibility();
      }
      if (next.isFitted !== prev.isFitted) this.applyOptions();
      prev = next;
    });
  }

  get state(): SessionState {
    return this.store.get();
  }

  set(patch: Partial<SessionState>): void {
    this.store.set(patch);
  }

  get t() {
    return this.env.t;
  }

  private historyEnabled(): boolean {
    const value = (this.props.hostConfig as { enableCommandHistory?: unknown })
      .enableCommandHistory;
    return value !== false && !this.env.user.pauseHistory;
  }

  /** Called on every render with the latest props and app values. */
  update(props: SessionProps, env: SessionEnv): void {
    const before = this.props;
    const envBefore = this.env;
    this.props = props;
    this.env = env;
    if (!this.term) return;
    if (
      before.isVisible !== props.isVisible ||
      before.splitScreen !== props.splitScreen
    ) {
      this.onVisibility();
      this.queueAutoConnect();
    }
    if (
      envBefore.config !== env.config ||
      envBefore.appTheme !== env.appTheme ||
      envBefore.look !== env.look ||
      envBefore.user.screenReaderMode !== env.user.screenReaderMode ||
      before.previewTheme !== props.previewTheme
    ) {
      this.applyOptions();
    }
    if (
      envBefore.config !== env.config ||
      envBefore.user.highlights !== env.user.highlights
    ) {
      this.updateHighlights();
    } else if (
      envBefore.appTheme !== env.appTheme ||
      envBefore.look !== env.look ||
      before.previewTheme !== props.previewTheme
    ) {
      this.highlights?.refresh();
    }
    if (
      envBefore.user.gpuRendering !== env.user.gpuRendering ||
      envBefore.user.inlineImages !== env.user.inlineImages ||
      !!envBefore.config.backgroundImage !== !!env.config.backgroundImage
    ) {
      this.loadRenderers();
    }
    if (
      before.hostConfig.id !== props.hostConfig.id ||
      envBefore.user.commandAutocomplete !== env.user.commandAutocomplete
    ) {
      this.loadAutocompleteHistory();
    }
  }

  /** The user's and host's highlights, plus the watch rules that are on. */
  updateHighlights(): void {
    this.highlights?.set([
      ...activeHighlightRules(
        this.env.config.hostHighlights,
        this.env.user.highlights,
      ),
      ...watchHighlights(this.props.sessionTabId),
    ]);
  }

  /** Opens xterm in the element once; later mounts only move it. */
  open(element: HTMLElement): void {
    this.element = element;
    if (this.term) return;
    this.wasHidden = !this.props.isVisible;
    this.teardown.push(openTerminal(this, element));
    // A deleted command is not suggested again.
    this.teardown.push(
      subscribeCommandHistory(
        () => this.loadAutocompleteHistory(),
        ["deleted"],
      ),
    );
    this.loadAutocompleteHistory();
    this.queueAutoConnect();
  }

  private rendererDispose: (() => void) | null = null;
  loadRenderers(): void {
    this.rendererDispose?.();
    this.rendererDispose = null;
    const term = this.term;
    if (!term?.element) return;
    const gpu =
      this.env.user.gpuRendering !== false && !this.env.config.backgroundImage;
    const images = this.env.user.inlineImages !== false;
    if (!gpu && !images) return;
    let cancelled = false;
    let addons: { dispose(): void } | null = null;
    void import("../terminal-renderers").then(({ loadRendererAddons }) => {
      if (cancelled || this.disposed) return;
      addons = loadRendererAddons(term, {
        gpuRendering: gpu,
        inlineImages: images,
      });
    });
    this.rendererDispose = () => {
      cancelled = true;
      addons?.dispose();
    };
  }

  applyOptions(): void {
    if (this.term && !this.disposed) applyTerminalOptions(this);
  }

  loadAutocompleteHistory(): void {
    const id = this.props.hostConfig.id;
    if (!id || !this.env.user.commandAutocomplete) {
      this.autocomplete.history = [];
      return;
    }
    getCommandHistory(this.env.api, id)
      .then((history) => {
        this.autocomplete.history = history;
      })
      .catch((error) => {
        console.error("Failed to load autocomplete history:", error);
        this.autocomplete.history = [];
      });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopped = true;
    this.shouldNotReconnect = true;
    this.isReconnecting = false;
    this.clearTimers();
    this.tracker.dispose();
    if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
    this.endRepaint?.();
    this.ws?.close();
    this.inputDisposable?.dispose();
    this.inputDisposable = null;
    this.rendererDispose?.();
    this.rendererDispose = null;
    for (const undo of this.teardown.splice(0)) undo();
    this.zmodem.dispose();
    this.search.dispose();
    this.term?.dispose();
    // Plugin frames can keep the handle after the tab closes; drop what
    // leads from here to the scrollback.
    this.term = null;
    this.fitAddon = null;
    this.element = null;
    this.outputListeners.clear();
    this.sessionListeners.clear();
  }

  clearTimers(): void {
    for (const key of [
      "reconnectTimer",
      "connectTimer",
      "mfaTimer",
      "browserSignInTimer",
      "browserCheckTimer",
      "notifyTimer",
    ] as const) {
      const timer = this[key];
      if (timer) clearTimeout(timer);
      this[key] = null;
    }
    this.stopPing();
  }

  stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  clearConnectTimer(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  setError(error: string | null): void {
    this.set({ connectionError: error });
  }

  log(entry: Parameters<SessionEnv["addLog"]>[0]): void {
    this.env.addLog(entry);
  }

  // Sizes

  hardRefresh(): void {
    try {
      this.term?.refresh(0, this.term.rows - 1);
    } catch (error) {
      console.error("Terminal operation failed:", error);
    }
  }

  fitTerminal(): void {
    this.fitAddon?.fit();
  }

  /** Fits to the box and tells the server when the size changed. */
  performFit(requireVisible = true): void {
    const term = this.term;
    if (!this.fitAddon || !term || this.isFitting) return;
    if (requireVisible && !this.props.isVisible) return;
    this.isFitting = true;
    try {
      this.fitTerminal();
      if (term.cols > 0 && term.rows > 0) {
        const last = this.lastFittedSize;
        if (!last || last.cols !== term.cols || last.rows !== term.rows) {
          this.scheduleNotify(term.cols, term.rows);
          this.lastFittedSize = { cols: term.cols, rows: term.rows };
        }
      }
      this.set({ isFitted: true });
    } finally {
      this.isFitting = false;
    }
  }

  scheduleNotify(cols: number, rows: number): void {
    if (!(cols > 0 && rows > 0)) return;
    this.pendingSize = { cols, rows };
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
    this.notifyTimer = setTimeout(() => {
      const next = this.pendingSize;
      const last = this.lastSentSize;
      if (!next) return;
      if (last && last.cols === next.cols && last.rows === next.rows) return;
      if (this.send({ type: "resize", data: next })) this.lastSentSize = next;
    }, 140);
  }

  changeFontSize(direction: -1 | 1): void {
    const term = this.term;
    if (!term) return;
    const current =
      term.options.fontSize ??
      this.fontSize ??
      DEFAULT_TERMINAL_CONFIG.fontSize;
    const next = getNextTerminalFontSize(current, direction);
    if (next === current) return;
    this.fontSize = next;
    term.options.fontSize = next;
    try {
      const key = fontSizeKey(this);
      saveFontSize(localStorage, key, this.env.config.fontSize, next);
    } catch {
      // Private mode or storage off.
    }
    this.performFit();
    this.hardRefresh();
  }

  /** Forgets sizes when hidden; refits and redraws when shown again. */
  private visibilityTimer: Timer | null = null;
  private wasHidden = false;
  private endRepaint: (() => void) | null = null;
  onVisibility(): void {
    const term = this.term;
    if (!term || !this.fitAddon) return;
    if (this.visibilityTimer) clearTimeout(this.visibilityTimer);
    if (!this.props.isVisible) {
      this.lastFittedSize = null;
      this.lastSentSize = null;
      this.wasHidden = true;
      return;
    }
    if (this.wasHidden) {
      this.wasHidden = false;
      this.repaint();
    }
    this.visibilityTimer = setTimeout(() => {
      if (!this.isFitting && term.cols > 0 && term.rows > 0) {
        this.performFit();
        const p = this.props;
        if (!p.splitScreen && !this.state.isConnecting && !p.disableAutoFocus) {
          requestAnimationFrame(() => {
            // Taking the focus would close a menu opened while connecting.
            if (!document.activeElement?.closest("[role=menu], [role=dialog]"))
              term.focus();
          });
        }
      }
    }, 50);
  }

  /**
   * A hidden tab sits under content-visibility:hidden, which pauses xterm's
   * renderer, and the GPU can drop the glyph texture meanwhile. So the canvas
   * stays hidden until a full redraw with a fresh texture has landed;
   * otherwise old frames and half drawn rows show until the next resize.
   */
  repaint(): void {
    const term = this.term;
    if (!term) return;
    this.endRepaint?.();
    this.set({ isRepainting: true });
    let done = false;
    const rendered = term.onRender(() => finish());
    const fallback = setTimeout(() => finish(), REPAINT_WAIT_MS);
    const finish = () => {
      if (done) return;
      done = true;
      rendered.dispose();
      clearTimeout(fallback);
      this.endRepaint = null;
      if (!this.disposed) this.set({ isRepainting: false });
    };
    this.endRepaint = finish;
    repaintTerminal(term);
    // After the tab node is shown, so the fit reads the real box.
    requestAnimationFrame(() => {
      if (!done && !this.disposed && this.props.isVisible) this.performFit();
    });
  }

  // Input

  /** Raw socket send. False when the socket is not open. */
  send(message: unknown): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    const typed = message as { type?: unknown; data?: unknown };
    if (typed.type === "input" && typeof typed.data === "string") {
      this.shell?.noteInput(typed.data);
    }
    this.ws.send(JSON.stringify(message));
    return true;
  }

  /**
   * Everything the user types passes here, so a broadcast group and watch
   * rules see it. Passwords, startup commands and plugin sends don't.
   */
  mirrorInput(data: string): void {
    const tabId = this.props.sessionTabId;
    if (!tabId || this.suppressMirror) return;
    noteWatchInput(tabId);
    mirrorTypedInput(tabId, data);
  }

  sendUserInput(data: string): void {
    if (!this.send({ type: "input", data })) return;
    this.mirrorInput(data);
  }

  /** Runs a command for a panel or slot, the way the old dock did. */
  runCommand(command: string): void {
    const trimmed = command.trim();
    if (!trimmed || this.ws?.readyState !== WebSocket.OPEN) return;
    this.autocomplete.clearSuggestion();
    // Replaces what was typed so far, and is no typing of its own.
    this.tracker.command = "";
    this.send({ type: "input", data: `${trimmed}\r` });
    setTimeout(() => this.term?.focus(), 50);
  }

  emitSessionMessage(raw: TerminalSessionMessage): void {
    const message: TerminalSessionMessage = { ...raw, seq: ++this.sessionSeq };
    if (message.type === "connected" || message.type === "session_closed") {
      this.connectMessages = null;
    } else if (this.connectMessages) {
      this.connectMessages.push(message);
      if (this.connectMessages.length > 50) this.connectMessages.shift();
    }
    if (
      message.type === "participants" &&
      Array.isArray(message.participants)
    ) {
      this.lastParticipants = message;
      this.set({
        sessionShared: message.participants.some(
          (p) => !(p as { isOwner?: boolean } | null)?.isOwner,
        ),
      });
    } else if (message.type === "session_closed") {
      this.lastParticipants = null;
      this.set({ sessionShared: false });
    }
    for (const listener of this.sessionListeners) {
      try {
        listener(message);
      } catch (error) {
        console.error("[terminal] overlay listener threw", error);
      }
    }
  }

  async logTerminalActivity(): Promise<void> {
    const hc = this.props.hostConfig;
    if (!hc.id || this.activityLogged || this.activityLogging) return;
    this.activityLogging = true;
    this.activityLogged = true;
    try {
      await logActivity(
        "terminal",
        hc.id,
        hc.name || `${hc.username}@${hc.ip}`,
      );
    } catch (err) {
      console.warn("Failed to log terminal activity:", err);
      this.activityLogged = false;
    } finally {
      this.activityLogging = false;
    }
  }

  private queueAutoConnect(): void {
    if (this.autoConnectQueued) return;
    this.autoConnectQueued = true;
    queueMicrotask(() => {
      this.autoConnectQueued = false;
      this.autoConnect();
    });
  }

  autoConnect(): void {
    connection.autoConnect(this);
  }

  attemptReconnection(): void {
    connection.attemptReconnection(this);
  }

  connectToHost(cols: number, rows: number): Promise<void> {
    return connection.connectToHost(this, cols, rows);
  }

  /** Reconnect from the error line, the menu or another tool. */
  reconnect(): void {
    connection.reconnect(this);
  }

  /** Enter after the shell ended starts a new one in the same tab. */
  reconnectAfterEnd(): void {
    connection.reconnectAfterEnd(this);
  }

  endSession(): void {
    connection.endSession(this);
  }

  disconnect(): void {
    connection.disconnect(this);
  }

  /** The $ask username prompt was answered. */
  submitUsername(name: string, remember: (name: string) => void): void {
    connection.submitUsername(this, name, remember);
  }

  recentUsernames(): string[] {
    return connection.recentUsernames(this);
  }

  /** Ctrl+Shift+A and the menu toggle the first docked panel. */
  toggleDock(): void {
    const first = this.env.dockIds[0];
    this.set({
      dock: this.state.dock || !first ? null : { id: first, props: {} },
    });
  }

  closeDock(): void {
    this.set({ dock: null });
    setTimeout(() => this.term?.focus(), 50);
  }
}
