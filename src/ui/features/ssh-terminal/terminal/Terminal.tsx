import "@xterm/xterm/css/xterm.css";
import { loadRendererAddons } from "./terminal-renderers";
import {
  asksForUsername,
  recentUsernames,
  rememberUsername,
  validUsername,
} from "@/lib/ask-username";
import {
  fontSizeStorageKey as getFontSizeStorageKey,
  readFontSize,
  saveFontSize,
} from "./font-size-storage";
import { getErrorMessage, safeSignInUrl } from "./terminal-helpers";
/* eslint-disable react-hooks/exhaustive-deps */
import {
  useEffect,
  useRef,
  useState,
  useImperativeHandle,
  forwardRef,
  useCallback,
  useMemo,
} from "react";
import { useXTerm } from "react-xtermjs";
import { FitAddon } from "@xterm/addon-fit";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { selectedTextToCopy } from "./terminal-clipboard-actions";
import {
  isWholeAltScreenSelected,
  textForCopy,
  type FullCopy,
} from "./tmux-full-copy";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { SearchAddon } from "@xterm/addon-search";
import {
  deleteCommandFromHistory,
  getCommandHistory,
  hostSetting,
} from "../terminal-api";
import { useTerminalSettings } from "../terminal-settings";
import {
  DEFAULT_TERMINAL_CONFIG,
  TERMINAL_FONTS,
  resolveTerminalFontFamily,
} from "../look/terminal-themes";
import { resolveTermixThemeColors } from "../look/terminal-theme";
import {
  ensureTerminalFontsLoaded,
  repaintTerminal,
} from "../look/terminal-global-styles";
import {
  getNextTerminalFontSize,
  getTerminalFontZoomDirection,
} from "../look/terminal-font-zoom";
import { TmuxSessionPicker } from "./TmuxSessionPicker";
import { getTerminalBufferText } from "./terminal-buffer-text.ts";
import { createTerminalInputAccess } from "./terminal-input-access.ts";
import { isPaneNavHotkey } from "../lib/pane-nav-hotkey";
import {
  getMacLineNavigationSequence,
  isMacClearKey,
} from "../lib/mac-line-navigation";
import { useCommandTracker } from "./command-history/useCommandTracker";
import {
  isAtPasswordPrompt as isWaitingAtPasswordPrompt,
  isPasswordPrompt as endsInPasswordPrompt,
  isSudoPrompt as isSudoPromptOutput,
  stripAnsi,
  suTargetUser,
} from "../../../../types/ssh-terminal/password-prompt";
import {
  createRedrawGuard,
  highlightTerminalOutput,
  updateControlStringMode,
} from "../lib/terminal-syntax-highlighter";
import { useCommandHistory } from "./command-history/CommandHistoryContext";
import { getAndroidHardwareKeySequence } from "./android-hardware-keyboard";
import {
  buildFileUploadFormData,
  buildImageUploadFormData,
  isConvertibleImage,
  selectImageUploadApi,
  type TerminalImageUploadSource,
} from "./terminal-image-upload";
import { TERMINAL_UPLOAD_MAX_BYTES } from "../../../../types/ssh-terminal/terminal-upload";
import { createTerminalNativePasteHandler } from "./terminal-native-paste";
import { createTerminalImageDropHandlers } from "./terminal-image-drop";
import { TerminalSearchBar } from "./search/TerminalSearchBar.tsx";
import {
  CommandAutocomplete,
  CommandAutosuggestion,
} from "./command-history/CommandAutocomplete.tsx";
import {
  TERMINAL_SIDE_PANEL_SLOT,
  TERMINAL_OVERLAY_SLOT,
  type TerminalOverlayProps,
  type TerminalSessionMessage,
  type TerminalSlotApi,
} from "./terminal-slots";
import { toast } from "sonner";
import { FileUp, Save } from "lucide-react";

import { BroadcastBar } from "../terminal-tools/broadcast/BroadcastBar";
import {
  mirrorTypedInput,
  reportPasswordPrompt,
  sendToBroadcastGroup,
  useBroadcast,
} from "../terminal-tools/broadcast/broadcast-store";
import { readBufferLines as readXtermLines } from "../terminal-tools/buffer-lines";
import { FindAllResults } from "../terminal-tools/find-all/FindAllResults";
import {
  TerminalContextMenu,
  type TerminalMenuActions,
} from "../terminal-tools/TerminalContextMenu";
import { buildToolEntries, type ToolEntry } from "../terminal-tools/ToolsMenu";
import { WatchEditor } from "../terminal-tools/watch/WatchEditor";
import {
  noteWatchInput,
  useWatchCount,
} from "../terminal-tools/watch/watch-store";

import { ZmodemController, type ZmodemState } from "./zmodem-transfer.ts";
import { ZmodemBar } from "./ZmodemBar.tsx";
import type {
  PasswordFillResult,
  TerminalHandle,
  TerminalHostConfig,
  TerminalToolView,
} from "./terminal-types.ts";
import type { Host, TabType } from "../types";
import { historyCompletesTab, isTabKeyEvent } from "./terminal-key-event.ts";
import { installTouchWheelCoordinator } from "./touch-wheel-coordinator.ts";
import {
  createWheelGesture,
  terminalWheelAction,
  tmuxScrollLines,
  wheelHasNothingToScroll,
  wheelPixels,
} from "./terminal-wheel.ts";
import { loadTouchInputSettings } from "./touch-input-settings-store.ts";
import {
  createTerminalContextMenuHandler,
  getCopyOnSelect,
  getRightClickAction,
  handleTerminalClipboardKeyEvent,
} from "./terminal-clipboard.ts";
import { createUploadedPathInput } from "./terminal-image-path.ts";
import { shouldRunPostConnect } from "./post-connect.ts";
import {
  dispatchKeybindingAction,
  isOwnKeybindingAction,
  isTerminalKeybindingAction,
} from "../lib/keybinding-dispatch";
import {
  TerminalLocalEcho,
  resolveLocalEchoMode,
} from "../lib/terminal-local-echo";
export type { TerminalHandle, TerminalHostConfig } from "./terminal-types.ts";
import { RobustClipboardProvider } from "@/lib/clipboard-provider";
import { copyToClipboard, readFromClipboard } from "@/lib/clipboard";
import { resolveConnectionOrigin } from "@/lib/connection-origin";
import { pluginWsUrl } from "@/lib/plugin-transport";
import { TOTPDialog } from "@/ssh/dialogs/TOTPDialog";
import { SSHAuthDialog } from "@/ssh/dialogs/SSHAuthDialog";
import { PassphraseDialog } from "@/ssh/dialogs/PassphraseDialog";
import { BrowserSignInDialog } from "@/ssh/dialogs/BrowserSignInDialog";
import { HostKeyVerificationDialog } from "@/ssh/dialogs/HostKeyVerificationDialog";
import { useTheme } from "@/components/theme-provider";
import { globalShortcutHandler } from "@/lib/global-shortcut-handler";
import { isTabJumpHotkey } from "@/lib/tab-jump-hotkey";
import { useConfirm, PanePrompt } from "@/components/surface/surface-scope";
import { ComponentSlot } from "@/shell/ActionSlot";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { DataSlot } from "@/components/data-view/DataSlot";
import {
  ConnectionLogProvider,
  useConnectionLog,
} from "@/ssh/connection-log/ConnectionLogContext";
import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { hydrateLocalSharedHostAuth } from "@/lib/remote-server-api";
import { findMatchingKeybinding } from "@/lib/keybinding-match";
import { type CustomKeybinding } from "@/types/keybindings";
import { isElectron } from "@/lib/electron";
import {
  useTranslation,
  invokeAction,
  usePluginApi,
  usePluginApiFor,
  useSlotContributions,
  getCustomKeybindings,
  runKeybindingAction,
  logActivity,
  getHostPassword,
  patchOpenTab,
  useHost,
  useHosts,
  useTabs,
} from "@/app-api";
import { useRemoteImage } from "@/lib/remote-image";
import { applyTerminalPadding } from "./terminal-padding";
import { createFlowAcker } from "./flow-ack";
import {
  rememberTmuxSession,
  type RememberedTmuxSession,
} from "./tmux-reattach";

type HostKeyVerificationData = Omit<
  React.ComponentProps<typeof HostKeyVerificationDialog>,
  "isOpen" | "scenario" | "onAccept" | "onReject" | "backgroundColor"
>;

interface SSHTerminalProps {
  hostConfig: TerminalHostConfig;
  isVisible: boolean;
  title?: string;
  showTitle?: boolean;
  splitScreen?: boolean;
  onClose?: () => void;
  onTitleChange?: (title: string) => void;
  initialPath?: string;
  executeCommand?: string;
  /** Attach to this tmux session right after connecting (tmux monitor). */
  tmuxAttachSession?: string;
  /** The tmux session executeCommand attaches to, so the wheel can scroll it. */
  tmuxSession?: string;
  onOpenFileManager?: (path?: string) => void;
  onOpenFileInEditor?: (filePath: string) => void;
  previewTheme?: string | null;
  /** When true, suppress automatic focus on connect/visibility change. */
  disableAutoFocus?: boolean;
  isQuickConnect?: boolean;
  onSaveQuickConnect?: () => Promise<void>;
  /** Opens the host's editor, offered when the connection fails. */
  onEditHost?: () => void;
  /** Full host record, used to drive the context-aware terminal toolbar. */
  host?: Host;
  onOpenTab?: (type: TabType) => void;
  /** False when this terminal sits in an unfocused split pane. */
  isFocusedPane?: boolean;
  /** Fires when the backend reports the created session id (collab presenting). */
  onSessionReady?: (sessionId: string) => void;
  /** This terminal's tab. Embedded terminals have none and stay out of broadcasts. */
  sessionTabId?: string;
}

const ALTERNATE_SCREEN_SEQUENCE = /\x1b\[\?(47|1047|1049)([hl])/g;
/** A shell that ends sooner than this after connecting keeps its tab open. */
const QUICK_EXIT_MS = 5000;

function updateAlternateScreenMode(output: string, currentMode: boolean) {
  ALTERNATE_SCREEN_SEQUENCE.lastIndex = 0;
  let isActive = currentMode;
  let sawSequence = false;
  let match: RegExpExecArray | null;

  while ((match = ALTERNATE_SCREEN_SEQUENCE.exec(output)) !== null) {
    sawSequence = true;
    isActive = match[2] === "h";
  }

  return { isActive, sawSequence };
}

const TerminalInner = forwardRef<TerminalHandle, SSHTerminalProps>(
  function SSHTerminal(
    {
      hostConfig,
      isVisible,
      onSessionReady,
      splitScreen = false,
      onClose,
      onTitleChange,
      initialPath,
      executeCommand,
      tmuxAttachSession,
      tmuxSession,
      onOpenFileManager,
      onOpenFileInEditor,
      previewTheme,
      disableAutoFocus = false,
      isQuickConnect = false,
      onSaveQuickConnect,
      onEditHost,
      host,
      isFocusedPane: _isFocusedPane = true,
      sessionTabId,
    },
    ref,
  ) {
    const { t } = useTranslation();
    const api = usePluginApi();
    const remoteApi = usePluginApiFor("remote");
    const { instance: terminal, ref: xtermRef } = useXTerm();
    const commandHistoryContext = useCommandHistory();
    const confirm = useConfirm();
    const { theme: appTheme } = useTheme();
    const { addLog } = useConnectionLog();
    // An embedded terminal (a widget, another plugin's window) gets only a
    // connect config; the shell's record for the host carries its settings.
    const shellHost = useHost(host ? undefined : hostConfig.id);
    const settingsHost: object = host ?? shellHost ?? hostConfig;
    const { config: termSettings, user: termUser } =
      useTerminalSettings(settingsHost);
    // Callbacks bound once (socket handlers, xterm hooks) read these.
    const termSettingsRef = useRef(termSettings);
    termSettingsRef.current = termSettings;
    const termUserRef = useRef(termUser);
    termUserRef.current = termUser;
    const [zmodemState, setZmodemState] = useState<ZmodemState>({
      phase: "idle",
    });
    const zmodemRef = useRef<ZmodemController | null>(null);
    zmodemRef.current ??= new ZmodemController(setZmodemState);
    const imageInput = useRef<HTMLInputElement>(null);
    const toolButtons = useSlotContributions("terminal.toolbar", { host });
    const outputListenersRef = useRef(new Set<(data: string) => void>());

    const savedTheme = localStorage.getItem(
      `terminal_theme_host_${hostConfig.id}`,
    );
    const config = {
      ...termSettings,
      theme: savedTheme || termSettings.theme || DEFAULT_TERMINAL_CONFIG.theme,
    };

    // Ctrl+/- / Ctrl+wheel terminal zoom is persisted per-host and takes
    // precedence over the configured font size, so it survives the periodic
    // option refreshes (keepalive/refit/reconnect) that would otherwise snap
    // the size back to config.fontSize.
    const fontSizeStorageKey = getFontSizeStorageKey(
      hostConfig.syncId ?? hostConfig.id,
    );
    const configuredFontSize = config.fontSize;
    const fontSizePersistenceRef = useRef({
      key: fontSizeStorageKey,
      configured: configuredFontSize,
    });
    fontSizePersistenceRef.current = {
      key: fontSizeStorageKey,
      configured: configuredFontSize,
    };
    const readFontSizeOverride = () => {
      try {
        return readFontSize(
          localStorage,
          fontSizeStorageKey,
          configuredFontSize,
        );
      } catch {
        return null;
      }
    };
    const fontSizeOverride = readFontSizeOverride();
    if (fontSizeOverride !== null) {
      config.fontSize = fontSizeOverride;
    }

    const activeTheme = previewTheme || config.theme;
    const themeColors = resolveTermixThemeColors(
      activeTheme,
      appTheme,
      config.customThemeColors,
    );
    const backgroundImage = config.backgroundImage || "";
    const backgroundImageOpacity = config.backgroundImageOpacity ?? 0.15;
    const backgroundColor = backgroundImage
      ? "transparent"
      : themeColors.background;
    // Loaded through Termix: a plugin view can't load pictures from other sites.
    const backgroundSrc = useRemoteImage(
      backgroundImage,
      "/plugins/ssh-terminal/image",
    );
    const fitAddonRef = useRef<FitAddon | null>(null);
    const webSocketRef = useRef<WebSocket | null>(null);
    const cwdWaitersRef = useRef<Array<(path: string) => void>>([]);
    const fillWaitersRef = useRef<Array<(ok: boolean) => void>>([]);
    const terminalInputDisposableRef = useRef<{ dispose(): void } | null>(null);
    const localEchoRef = useRef<TerminalLocalEcho | null>(null);
    const sessionOriginRef = useRef<"local" | "remote">("local");
    // Set while an auto reconnect runs, so the old output stays on screen.
    const keepScrollbackRef = useRef(false);
    // The session ended but the tab stays open to show its output.
    const sessionEndedRef = useRef(false);
    const reconnectAfterEndRef = useRef<() => void>(() => {});
    const customKeybindingsRef = useRef<CustomKeybinding[]>([]);
    const resizeTimeout = useRef<NodeJS.Timeout | null>(null);
    const wasDisconnectedBySSH = useRef(false);
    const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const pongReceivedRef = useRef(true);
    const delayWaitersRef = useRef(
      new Map<number, (sshMs: number | null) => void>(),
    );
    const delayIdRef = useRef(0);
    const pongTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [accessRequestVerify, setAccessRequestVerify] = useState(false);
    const [accessRequestTab, setAccessRequestTab] = useState<string | null>(
      null,
    );
    const tabsApi = useTabs();

    const [isSavingQuickConnect, setIsSavingQuickConnect] = useState(false);
    const [isQuickConnectSaved, setIsQuickConnectSaved] = useState(false);
    const [isImageUploading, setIsImageUploading] = useState(false);
    const imageUploadRef = useRef(handleImageUpload);
    const [uploadedPathInput] = useState(createUploadedPathInput);
    const [isImageDragOver, setIsImageDragOver] = useState(false);
    const droppedFilesRef = useRef(handleDroppedFiles);
    const imageDropHandlers = useMemo(
      () =>
        createTerminalImageDropHandlers({
          uploadFiles: (files) => void droppedFilesRef.current(files),
          rejectFolders: () => toast.error(t("terminal.fileDropFolder")),
          setDragging: setIsImageDragOver,
        }),
      [t],
    );
    const [isConnecting, setIsConnecting] = useState(false);
    const [isFitted, setIsFitted] = useState(false);
    const [connectionError, setConnectionError] = useState<string | null>(null);
    const connectionErrorRef = useRef<string | null>(null);
    const [showDisconnectedOverlay, setShowDisconnectedOverlay] =
      useState(false);

    const updateConnectionError = useCallback((error: string | null) => {
      connectionErrorRef.current = error;
      setConnectionError(error);
    }, []);

    const [, setIsAuthenticated] = useState(false);
    const [totpRequired, setTotpRequired] = useState(false);
    const [totpPrompt, setTotpPrompt] = useState<string>("");
    const [isPasswordPrompt, setIsPasswordPrompt] = useState(false);
    const [mfaPromptMode, setMfaPromptMode] = useState<
      "totp" | "password" | "menu" | "push"
    >("totp");
    const [mfaWaiting, setMfaWaiting] = useState(false);
    const [showAuthDialog, setShowAuthDialog] = useState(false);
    const [authDialogReason, setAuthDialogReason] = useState<
      "no_keyboard" | "auth_failed" | "timeout"
    >("no_keyboard");
    const [showPassphraseDialog, setShowPassphraseDialog] = useState(false);
    // A host saved with the username "$ask" asks who to log in as.
    const askedUsernameRef = useRef<string | null>(null);
    const [askingUsername, setAskingUsername] = useState(false);
    const [usernameDraft, setUsernameDraft] = useState("");
    const [, setKeyboardInteractiveDetected] = useState(false);
    // A keyboard-interactive round finished in a browser, named after the
    // handler that claimed it (see "<id>_auth_required").
    const [browserSignIn, setBrowserSignIn] = useState<{
      id: string;
      label: string;
      url: string;
      code: string;
    } | null>(null);
    const browserSignInTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    // Overlays contributed by plugins (a Tailscale check, say) hear the
    // session's messages and may hold the connect timeout while they wait.
    const sessionListenersRef = useRef(
      new Set<(message: TerminalSessionMessage) => void>(),
    );
    const connectTimeoutHoldsRef = useRef(0);
    // Others watching this session. The participants overlay mounts only
    // then, and gets the last list it missed.
    const [sessionShared, setSessionShared] = useState(false);
    const lastParticipantsRef = useRef<TerminalSessionMessage | null>(null);
    // Messages of the connect in progress, for overlays that mount late (a
    // framed sign-in overlay can miss "auth required" otherwise).
    const connectMessagesRef = useRef<TerminalSessionMessage[] | null>(null);
    const sessionSeqRef = useRef(0);
    const emitSessionMessage = (raw: TerminalSessionMessage) => {
      const message: TerminalSessionMessage = {
        ...raw,
        seq: ++sessionSeqRef.current,
      };
      if (message.type === "connected" || message.type === "session_closed") {
        connectMessagesRef.current = null;
      } else if (connectMessagesRef.current) {
        connectMessagesRef.current.push(message);
        if (connectMessagesRef.current.length > 50) {
          connectMessagesRef.current.shift();
        }
      }
      if (
        message.type === "participants" &&
        Array.isArray(message.participants)
      ) {
        lastParticipantsRef.current = message;
        setSessionShared(
          message.participants.some(
            (participant) =>
              !(participant as { isOwner?: boolean } | null)?.isOwner,
          ),
        );
      } else if (message.type === "session_closed") {
        lastParticipantsRef.current = null;
        setSessionShared(false);
      }
      for (const listener of sessionListenersRef.current) {
        try {
          listener(message);
        } catch (error) {
          console.error("[terminal] overlay listener threw", error);
        }
      }
    };

    const currentHostIdRef = useRef<number | null>(null);
    const currentHostConfigRef = useRef<TerminalHostConfig | null>(null);

    const [hostKeyVerification, setHostKeyVerification] = useState<{
      isOpen: boolean;
      scenario: "new" | "changed";
      data: HostKeyVerificationData;
    } | null>(null);

    const sessionIdRef = useRef<string | null>(null);
    const isAttachingSessionRef = useRef<boolean>(false);
    // Consumed on first connectToHost call so retries don't re-attempt a stale session
    const pendingRestoredSessionIdRef = useRef<string | null>(
      hostConfig.restoredSessionId ?? null,
    );
    const [linkClickDialog, setLinkClickDialog] = useState<{
      url: string;
    } | null>(null);

    useEffect(() => {
      if (!linkClickDialog) return;

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setLinkClickDialog(null);
      };

      window.addEventListener("keydown", handleKeyDown, true);
      return () => window.removeEventListener("keydown", handleKeyDown, true);
    }, [linkClickDialog]);

    const [tmuxSessionPicker, setTmuxSessionPicker] = useState<{
      sessions: Array<{
        name: string;
        created: number;
        lastActivity: number;
        windows: number;
        attachedClients: number;
      }>;
    } | null>(null);
    const tmuxSessionNameRef = useRef<string | null>(null);
    // The tmux session to attach again when this tab has to log in anew
    // (its session on the server ended, e.g. after the computer slept).
    const tmuxReattachRef = useRef<RememberedTmuxSession | null>(null);
    const tmuxSessionPropRef = useRef(tmuxSession);
    tmuxSessionPropRef.current = tmuxSession;
    const [isTmuxAttached, setIsTmuxAttached] = useState(false);
    const tmuxCopyModeHintShownRef = useRef(false);
    // tmux's whole pane history, standing in for a select all of its screen.
    const fullCopyRef = useRef<FullCopy | null>(null);
    const captureRequestRef = useRef<{ id: number; selection: string } | null>(
      null,
    );

    const isVisibleRef = useRef<boolean>(false);
    const isFittingRef = useRef(false);
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const reconnectAttempts = useRef(0);
    const maxReconnectAttempts = 8;
    const isUnmountingRef = useRef(false);
    const shouldNotReconnectRef = useRef(false);
    const isReconnectingRef = useRef(false);
    const isConnectingRef = useRef(false);
    const wasConnectedRef = useRef(false);
    const connectedAtRef = useRef(0);
    const wasSessionExpiredRef = useRef(false);

    useEffect(() => {
      isUnmountingRef.current = false;
      shouldNotReconnectRef.current = false;
      isReconnectingRef.current = false;
      isConnectingRef.current = false;
      reconnectAttempts.current = 0;
      wasConnectedRef.current = false;
      isAttachingSessionRef.current = false;

      return () => {};
    }, [hostConfig.id, hostConfig.instanceId]);
    const connectionAttemptIdRef = useRef(0);
    const totpTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const connectionTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const activityLoggedRef = useRef(false);
    const commandHistoryTrackingEnabled = hostSetting(
      hostConfig,
      "enableCommandHistory",
      true,
    );

    const lastCommandRef = useRef("");
    const outputTailRef = useRef("");
    const passwordInputRef = useRef(false);
    const sessionTabIdRef = useRef(sessionTabId);
    sessionTabIdRef.current = sessionTabId;
    const suppressMirrorRef = useRef(false);
    const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
    const [showWatch, setShowWatch] = useState(false);
    const [searchAllTerminals, setSearchAllTerminals] = useState(false);
    const [customKeyOpen, setCustomKeyOpen] = useState(false);
    const [customKey, setCustomKey] = useState("");
    const broadcast = useBroadcast();
    useWatchCount(sessionTabId);
    const inBroadcast =
      !!sessionTabId && broadcast.members.includes(sessionTabId);

    // Everything the user types passes here, so a broadcast group and watch
    // rules see it. Passwords, startup commands and plugin sends don't.
    const mirrorInput = useCallback((data: string) => {
      const tabId = sessionTabIdRef.current;
      if (!tabId || suppressMirrorRef.current) return;
      noteWatchInput(tabId);
      mirrorTypedInput(tabId, data);
    }, []);
    const sendUserInput = useCallback(
      (data: string) => {
        if (webSocketRef.current?.readyState !== 1) return;
        webSocketRef.current.send(JSON.stringify({ type: "input", data }));
        mirrorInput(data);
      },
      [mirrorInput],
    );
    const alternateScreenModeRef = useRef(false);

    const { trackInput, getCurrentCommand, updateCurrentCommand } =
      useCommandTracker({
        hostId: hostConfig.id,
        enabled: commandHistoryTrackingEnabled,
        onLineSubmitted: (line) => {
          lastCommandRef.current = line;
        },
        isPasswordInput: () => passwordInputRef.current,
        isFullScreen: () => alternateScreenModeRef.current,
        onCommandExecuted: (command) => {
          if (!autocompleteHistory.current.includes(command)) {
            autocompleteHistory.current = [
              command,
              ...autocompleteHistory.current,
            ];
          }
        },
      });

    const getCurrentCommandRef = useRef(getCurrentCommand);
    const updateCurrentCommandRef = useRef(updateCurrentCommand);

    useEffect(() => {
      getCurrentCommandRef.current = getCurrentCommand;
      updateCurrentCommandRef.current = updateCurrentCommand;
    }, [getCurrentCommand, updateCurrentCommand]);

    const [showAutocomplete, setShowAutocomplete] = useState(false);
    const [autocompleteSuggestions, setAutocompleteSuggestions] = useState<
      string[]
    >([]);
    const [autocompleteSelectedIndex, setAutocompleteSelectedIndex] =
      useState(0);
    const [autocompletePosition, setAutocompletePosition] = useState({
      top: 0,
      left: 0,
    });
    const [autosuggestion, setAutosuggestion] = useState("");
    const [autosuggestionPosition, setAutosuggestionPosition] = useState({
      top: 0,
      left: 0,
    });
    const [autosuggestionStyle, setAutosuggestionStyle] =
      useState<React.CSSProperties>({});
    const [dock, setDock] = useState<{
      id: string;
      props: Record<string, unknown>;
    } | null>(null);
    const dockContributions = useSlotContributions(TERMINAL_SIDE_PANEL_SLOT, {
      host,
    });
    const hasDock = dockContributions.length > 0;
    const autocompleteHistory = useRef<string[]>([]);
    const currentAutocompleteCommand = useRef<string>("");
    const currentAutosuggestionCommand = useRef<string>("");

    const showAutocompleteRef = useRef(false);
    const autocompleteSuggestionsRef = useRef<string[]>([]);
    const autocompleteSelectedIndexRef = useRef(0);
    const autosuggestionRef = useRef("");
    const autosuggestionSuppressedRef = useRef(false);

    const searchAddonRef = useRef<SearchAddon | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const [showSearch, setShowSearch] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
    const [searchWholeWord, setSearchWholeWord] = useState(false);
    const [searchRegex, setSearchRegex] = useState(false);
    const [searchResultIndex, setSearchResultIndex] = useState(-1);
    const [searchResultCount, setSearchResultCount] = useState(0);

    const showSearchRef = useRef(false);
    const searchQueryRef = useRef("");
    const searchCaseSensitiveRef = useRef(false);
    const searchWholeWordRef = useRef(false);
    const searchRegexRef = useRef(false);

    const [showHistoryDialog] = useState(false);
    const [, setCommandHistory] = useState<string[]>([]);
    const [, setIsLoadingHistory] = useState(false);

    const setIsLoadingRef = useRef(commandHistoryContext.setIsLoading);
    const setCommandHistoryContextRef = useRef(
      commandHistoryContext.setCommandHistory,
    );

    useEffect(() => {
      setIsLoadingRef.current = commandHistoryContext.setIsLoading;
      setCommandHistoryContextRef.current =
        commandHistoryContext.setCommandHistory;
    }, [
      commandHistoryContext.setIsLoading,
      commandHistoryContext.setCommandHistory,
    ]);

    useEffect(() => {
      if (showHistoryDialog && hostConfig.id) {
        setIsLoadingHistory(true);
        setIsLoadingRef.current(true);
        getCommandHistory(api, hostConfig.id!)
          .then((history) => {
            setCommandHistory(history);
            setCommandHistoryContextRef.current(history);
          })
          .catch((error) => {
            console.error("Failed to load command history:", error);
            setCommandHistory([]);
            setCommandHistoryContextRef.current([]);
          })
          .finally(() => {
            setIsLoadingHistory(false);
            setIsLoadingRef.current(false);
          });
      }
    }, [showHistoryDialog, hostConfig.id]);

    useEffect(() => {
      const autocompleteEnabled = termUser.commandAutocomplete;

      if (hostConfig.id && autocompleteEnabled) {
        getCommandHistory(api, hostConfig.id!)
          .then((history) => {
            autocompleteHistory.current = history;
          })
          .catch((error) => {
            console.error("Failed to load autocomplete history:", error);
            autocompleteHistory.current = [];
          });
      } else {
        autocompleteHistory.current = [];
      }
    }, [hostConfig.id, termUser.commandAutocomplete]);

    useEffect(() => {
      showAutocompleteRef.current = showAutocomplete;
    }, [showAutocomplete]);

    useEffect(() => {
      autocompleteSuggestionsRef.current = autocompleteSuggestions;
    }, [autocompleteSuggestions]);

    useEffect(() => {
      autocompleteSelectedIndexRef.current = autocompleteSelectedIndex;
    }, [autocompleteSelectedIndex]);

    useEffect(() => {
      showSearchRef.current = showSearch;
    }, [showSearch]);

    useEffect(() => {
      searchQueryRef.current = searchQuery;
    }, [searchQuery]);

    useEffect(() => {
      searchCaseSensitiveRef.current = searchCaseSensitive;
    }, [searchCaseSensitive]);

    useEffect(() => {
      searchWholeWordRef.current = searchWholeWord;
    }, [searchWholeWord]);

    useEffect(() => {
      searchRegexRef.current = searchRegex;
    }, [searchRegex]);

    useEffect(() => {
      if (showSearch) {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    }, [showSearch]);

    useEffect(() => {
      autosuggestionRef.current = autosuggestion;
    }, [autosuggestion]);

    // History means nothing inside tmux, vim or less, so Tab and
    // suggestions go to the app there.
    const isAutocompleteEnabled = useCallback(
      () =>
        termUserRef.current.commandAutocomplete &&
        !alternateScreenModeRef.current,
      [],
    );

    const getCursorScreenPosition = useCallback(() => {
      if (!terminal || !xtermRef.current) return null;

      const screen =
        xtermRef.current.querySelector<HTMLElement>(".xterm-screen") ??
        xtermRef.current;
      const rows =
        xtermRef.current.querySelector<HTMLElement>(".xterm-rows") ?? screen;
      const screenRect = screen.getBoundingClientRect();
      const rowsRect = rows.getBoundingClientRect();
      const computedStyle = window.getComputedStyle(rows);
      const terminalWithCore = terminal as typeof terminal & {
        _core?: {
          _renderService?: {
            dimensions?: {
              css?: {
                cell?: {
                  width?: number;
                  height?: number;
                };
              };
            };
          };
        };
      };
      const measuredCell =
        terminalWithCore._core?._renderService?.dimensions?.css?.cell;
      const fallbackCellWidth =
        terminal.cols > 0 ? rowsRect.width / terminal.cols : 10;
      const fallbackCellHeight =
        terminal.rows > 0 ? rowsRect.height / terminal.rows : 20;
      const cellWidth = measuredCell?.width || fallbackCellWidth;
      const cellHeight = measuredCell?.height || fallbackCellHeight;
      const fontSize =
        typeof terminal.options.fontSize === "number"
          ? `${terminal.options.fontSize}px`
          : computedStyle.fontSize;
      const lineHeight =
        typeof terminal.options.lineHeight === "number"
          ? `${cellHeight}px`
          : computedStyle.lineHeight;
      const fontFamily =
        typeof terminal.options.fontFamily === "string"
          ? terminal.options.fontFamily
          : computedStyle.fontFamily;

      return {
        top: Math.max(
          0,
          screenRect.top + terminal.buffer.active.cursorY * cellHeight,
        ),
        left: Math.max(
          0,
          screenRect.left + terminal.buffer.active.cursorX * cellWidth,
        ),
        style: {
          fontFamily,
          fontSize,
          lineHeight,
          letterSpacing: `${terminal.options.letterSpacing ?? 0}px`,
        },
      };
    }, [terminal, xtermRef]);

    const clearAutosuggestion = useCallback(() => {
      autosuggestionRef.current = "";
      currentAutosuggestionCommand.current = "";
      setAutosuggestion("");
    }, []);

    const updateAutosuggestion = useCallback(() => {
      if (!isAutocompleteEnabled() || autosuggestionSuppressedRef.current) {
        clearAutosuggestion();
        return;
      }

      const currentCommand = getCurrentCommandRef.current().trim();
      if (!currentCommand || showAutocompleteRef.current) {
        clearAutosuggestion();
        return;
      }

      const suggestion = autocompleteHistory.current.find(
        (command) =>
          command.startsWith(currentCommand) &&
          command !== currentCommand &&
          command.length > currentCommand.length,
      );

      if (!suggestion) {
        clearAutosuggestion();
        return;
      }

      const position = getCursorScreenPosition();
      if (!position) {
        clearAutosuggestion();
        return;
      }

      const suffix = suggestion.substring(currentCommand.length);
      currentAutosuggestionCommand.current = currentCommand;
      autosuggestionRef.current = suffix;
      setAutosuggestion(suffix);
      setAutosuggestionPosition({ top: position.top, left: position.left });
      setAutosuggestionStyle(position.style);
    }, [clearAutosuggestion, getCursorScreenPosition, isAutocompleteEnabled]);

    const scheduleAutosuggestionUpdate = useCallback(() => {
      window.requestAnimationFrame(() => {
        updateAutosuggestion();
      });
    }, [updateAutosuggestion]);

    const acceptAutosuggestion = useCallback(() => {
      const suffix = autosuggestionRef.current;
      if (!suffix || webSocketRef.current?.readyState !== 1) return false;

      for (const char of suffix) sendUserInput(char);

      updateCurrentCommandRef.current(
        `${currentAutosuggestionCommand.current}${suffix}`,
      );
      autosuggestionSuppressedRef.current = false;
      clearAutosuggestion();
      return true;
    }, [clearAutosuggestion, sendUserInput]);

    const firstDockId = dockContributions[0]?.actionId;
    // Ctrl+Shift+A and the floating button toggle the first docked panel.
    const toggleDock = useCallback(() => {
      setDock((open) =>
        open || !firstDockId ? null : { id: firstDockId, props: {} },
      );
    }, [firstDockId]);

    const closeDock = useCallback(() => {
      setDock(null);
      setTimeout(() => terminal?.focus(), 50);
    }, [terminal]);

    const handleRunCommandInTerminal = useCallback(
      (command: string) => {
        const trimmedCommand = command.trim();
        if (
          !trimmedCommand ||
          webSocketRef.current?.readyState !== WebSocket.OPEN
        ) {
          return;
        }

        clearAutosuggestion();
        trackInput(trimmedCommand);
        webSocketRef.current.send(
          JSON.stringify({ type: "input", data: `${trimmedCommand}\r` }),
        );
        setTimeout(() => terminal?.focus(), 50);
      },
      [clearAutosuggestion, terminal, trackInput],
    );

    const slotApiRef = useRef<TerminalSlotApi | null>(null);
    const slotApi = useMemo<TerminalSlotApi>(
      () => ({
        host,
        getBufferText: () => getTerminalBufferText(terminal),
        sessionId: () => sessionIdRef.current,
        openSidePanel: (panelId, props) =>
          setDock({ id: panelId, props: props ?? {} }),
        runCommand: handleRunCommandInTerminal,
        getShareTarget: () =>
          isConnected &&
          !isQuickConnect &&
          !hostConfig.joinShareId &&
          typeof hostConfig.id === "number" &&
          sessionIdRef.current
            ? {
                hostId: hostConfig.id,
                sessionId: sessionIdRef.current,
                protocol: "ssh" as const,
                tabInstanceId: hostConfig.instanceId,
                origin: sessionOriginRef.current,
              }
            : null,
      }),
      [
        host,
        terminal,
        handleRunCommandInTerminal,
        isConnected,
        isQuickConnect,
        hostConfig.joinShareId,
        hostConfig.id,
        hostConfig.instanceId,
      ],
    );
    slotApiRef.current = slotApi;

    const overlayProps = useMemo<TerminalOverlayProps>(
      () => ({
        host,
        backgroundColor,
        subscribe: (listener) => {
          sessionListenersRef.current.add(listener);
          const missed = [...(connectMessagesRef.current ?? [])];
          const last = lastParticipantsRef.current;
          if (last) missed.push(last);
          if (missed.length > 0) {
            queueMicrotask(() => {
              for (const message of missed) {
                if (!sessionListenersRef.current.has(listener)) return;
                listener(message);
              }
            });
          }
          return () => {
            sessionListenersRef.current.delete(listener);
          };
        },
        holdConnectTimeout: (held) => {
          if (held) {
            connectTimeoutHoldsRef.current += 1;
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else {
            connectTimeoutHoldsRef.current = Math.max(
              0,
              connectTimeoutHoldsRef.current - 1,
            );
          }
        },
        fail: (message) => {
          updateConnectionError(message);
          webSocketRef.current?.close();
        },
        disconnect: () => webSocketRef.current?.close(),
        send: (type, data) => {
          if (webSocketRef.current?.readyState === WebSocket.OPEN) {
            webSocketRef.current.send(JSON.stringify({ type, data }));
          }
        },
        connectPayload: () => ({
          hostId: currentHostIdRef.current,
          cols: terminal?.cols || 80,
          rows: terminal?.rows || 24,
          hostConfig: currentHostConfigRef.current,
        }),
        input: createTerminalInputAccess(terminal),
      }),
      [host, backgroundColor, updateConnectionError, terminal],
    );

    const activityLoggingRef = useRef(false);
    const { hosts: savedHosts } = useHosts();
    const savedHostsRef = useRef(savedHosts);
    savedHostsRef.current = savedHosts;
    const passwordPromptShownRef = useRef(false);
    const passwordPromptBufferRef = useRef("");
    const controlStringModeRef = useRef(false);
    const redrawGuardRef = useRef(createRedrawGuard());

    const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
    const pendingSizeRef = useRef<{ cols: number; rows: number } | null>(null);
    const notifyTimerRef = useRef<NodeJS.Timeout | null>(null);
    const lastFittedSizeRef = useRef<{ cols: number; rows: number } | null>(
      null,
    );
    const terminalFontSizeRef = useRef(config.fontSize);
    const DEBOUNCE_MS = 140;

    const logTerminalActivity = async () => {
      if (
        !hostConfig.id ||
        activityLoggedRef.current ||
        activityLoggingRef.current
      ) {
        return;
      }

      activityLoggingRef.current = true;
      activityLoggedRef.current = true;

      try {
        const hostName =
          hostConfig.name || `${hostConfig.username}@${hostConfig.ip}`;
        await logActivity("terminal", hostConfig.id, hostName);
      } catch (err) {
        console.warn("Failed to log terminal activity:", err);
        activityLoggedRef.current = false;
      } finally {
        activityLoggingRef.current = false;
      }
    };

    useEffect(() => {
      isVisibleRef.current = isVisible;
    }, [isVisible]);

    useEffect(() => {
      // One-shot: historical code polled every 5s but only ever flipped false→true.
      setIsAuthenticated(true);
    }, []);

    function hardRefresh() {
      try {
        if (
          terminal &&
          typeof (
            terminal as { refresh?: (start: number, end: number) => void }
          ).refresh === "function"
        ) {
          (
            terminal as { refresh?: (start: number, end: number) => void }
          ).refresh(0, terminal.rows - 1);
        }
      } catch (error) {
        console.error("Terminal operation failed:", error);
      }
    }

    const sharedSizeRef = useRef<{ cols: number; rows: number } | null>(null);

    function applySharedSize(msg: { cols?: unknown; rows?: unknown }) {
      if (!hostConfig.joinShareId || !terminal) return;
      const { cols, rows } = msg;
      if (
        typeof cols !== "number" ||
        typeof rows !== "number" ||
        !Number.isInteger(cols) ||
        !Number.isInteger(rows) ||
        cols < 1 ||
        rows < 1
      )
        return;
      sharedSizeRef.current = { cols, rows };
      terminal.resize(cols, rows);
    }

    function fitTerminal() {
      const size = sharedSizeRef.current;
      if (hostConfig.joinShareId && size) {
        terminal?.resize(size.cols, size.rows);
      } else {
        fitAddonRef.current?.fit();
      }
    }

    function performFit() {
      if (
        !fitAddonRef.current ||
        !terminal ||
        !isVisible ||
        isFittingRef.current
      ) {
        return;
      }

      isFittingRef.current = true;

      try {
        fitTerminal();
        if (terminal && terminal.cols > 0 && terminal.rows > 0) {
          const lastSize = lastFittedSizeRef.current;
          if (
            !lastSize ||
            lastSize.cols !== terminal.cols ||
            lastSize.rows !== terminal.rows
          ) {
            scheduleNotify(terminal.cols, terminal.rows);
            lastFittedSizeRef.current = {
              cols: terminal.cols,
              rows: terminal.rows,
            };
          }
        }
        setIsFitted(true);
      } finally {
        isFittingRef.current = false;
      }
    }

    function changeTerminalFontSize(direction: -1 | 1) {
      const currentFontSize =
        terminal.options.fontSize ??
        terminalFontSizeRef.current ??
        DEFAULT_TERMINAL_CONFIG.fontSize;
      const nextFontSize = getNextTerminalFontSize(currentFontSize, direction);

      if (nextFontSize === currentFontSize) {
        return;
      }

      terminalFontSizeRef.current = nextFontSize;
      terminal.options.fontSize = nextFontSize;
      try {
        saveFontSize(
          localStorage,
          fontSizePersistenceRef.current.key,
          fontSizePersistenceRef.current.configured,
          nextFontSize,
        );
      } catch {
        // ignore persistence failures (private mode, disabled storage)
      }
      performFit();
      hardRefresh();
    }

    function getSearchOptions() {
      return {
        caseSensitive: searchCaseSensitiveRef.current,
        wholeWord: searchWholeWordRef.current,
        regex: searchRegexRef.current,
        incremental: true,
        decorations: {
          matchBackground: `${themeColors.yellow}55`,
          matchBorder: themeColors.yellow,
          matchOverviewRuler: themeColors.yellow,
          activeMatchBackground: `${themeColors.foreground}33`,
          activeMatchBorder: themeColors.foreground,
          activeMatchColorOverviewRuler: themeColors.foreground,
        },
      };
    }

    function runSearch(direction: "next" | "previous", term?: string) {
      const searchAddon = searchAddonRef.current;
      const query = term ?? searchQueryRef.current;
      if (!searchAddon || !query) return;

      if (direction === "next") {
        searchAddon.findNext(query, getSearchOptions());
      } else {
        searchAddon.findPrevious(query, {
          ...getSearchOptions(),
          incremental: false,
        });
      }
    }

    function openSearch() {
      setShowSearch(true);
      if (searchQueryRef.current) {
        runSearch("next", searchQueryRef.current);
      }
    }

    function closeSearch() {
      searchAddonRef.current?.clearDecorations();
      setShowSearch(false);
      setSearchResultIndex(-1);
      setSearchResultCount(0);
      setTimeout(() => terminal?.focus(), 0);
    }

    function handleSearchQueryChange(value: string) {
      setSearchQuery(value);
      searchQueryRef.current = value;

      if (!value) {
        searchAddonRef.current?.clearDecorations();
        setSearchResultIndex(-1);
        setSearchResultCount(0);
        return;
      }

      runSearch("next", value);
    }

    function toggleSearchCaseSensitive() {
      searchCaseSensitiveRef.current = !searchCaseSensitiveRef.current;
      setSearchCaseSensitive(searchCaseSensitiveRef.current);
      runSearch("next");
    }

    function toggleSearchWholeWord() {
      searchWholeWordRef.current = !searchWholeWordRef.current;
      setSearchWholeWord(searchWholeWordRef.current);
      runSearch("next");
    }

    function toggleSearchRegex() {
      searchRegexRef.current = !searchRegexRef.current;
      setSearchRegex(searchRegexRef.current);
      runSearch("next");
    }

    function handleTotpSubmit(code: string) {
      const isPushMode = mfaPromptMode === "push";
      if (webSocketRef.current && (code || isPushMode)) {
        webSocketRef.current.send(
          JSON.stringify({
            type: isPasswordPrompt ? "password_response" : "totp_response",
            data: { code },
          }),
        );
        if (isPushMode) {
          // Server blocks until the phone approval completes; keep the dialog
          // open in a waiting state rather than closing it immediately. The
          // existing timeout continues running until "connected" or "error".
          setMfaWaiting(true);
          return;
        }
        if (totpTimeoutRef.current) {
          clearTimeout(totpTimeoutRef.current);
          totpTimeoutRef.current = null;
        }
        setTotpRequired(false);
        setTotpPrompt("");
        setIsPasswordPrompt(false);
      }
    }

    /**
     * Closes the MFA dialog and stops its timer. Also used once the server
     * has moved past the prompt, so a push approval that was waiting doesn't
     * leave the dialog over the terminal or let the timer close the session.
     */
    function dismissMfaPrompt() {
      if (totpTimeoutRef.current) {
        clearTimeout(totpTimeoutRef.current);
        totpTimeoutRef.current = null;
      }
      setTotpRequired(false);
      setTotpPrompt("");
      setIsPasswordPrompt(false);
      setMfaPromptMode("totp");
      setMfaWaiting(false);
    }

    function handleTotpCancel() {
      dismissMfaPrompt();
      if (onClose) onClose();
    }

    function clearBrowserSignIn() {
      if (browserSignInTimeoutRef.current) {
        clearTimeout(browserSignInTimeoutRef.current);
        browserSignInTimeoutRef.current = null;
      }
      setBrowserSignIn(null);
    }

    function handleBrowserSignInContinue() {
      if (!browserSignIn || !webSocketRef.current) return;
      webSocketRef.current.send(
        JSON.stringify({
          type: `${browserSignIn.id}_auth_continue`,
          data: {},
        }),
      );
      clearBrowserSignIn();
    }

    function handleBrowserSignInCancel() {
      clearBrowserSignIn();
      if (onClose) onClose();
    }

    function handleBrowserSignInOpenUrl() {
      const url = safeSignInUrl(browserSignIn?.url);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    }

    function handleAuthDialogSubmit(credentials: {
      password?: string;
      sshKey?: string;
      keyPassword?: string;
    }) {
      if (webSocketRef.current && terminal) {
        webSocketRef.current.send(
          JSON.stringify({
            type: "reconnect_with_credentials",
            data: {
              cols: terminal.cols,
              rows: terminal.rows,
              password: credentials.password,
              sshKey: credentials.sshKey,
              keyPassword: credentials.keyPassword,
              hostConfig: {
                ...hostConfig,
                password: credentials.password,
                key: credentials.sshKey,
                keyPassword: credentials.keyPassword,
              },
            },
          }),
        );
        setShowAuthDialog(false);
        setIsConnecting(true);
      }
    }

    function handleAuthDialogCancel() {
      setShowAuthDialog(false);
      if (onClose) onClose();
    }

    function handlePassphraseSubmit(passphrase: string) {
      if (webSocketRef.current && terminal) {
        webSocketRef.current.send(
          JSON.stringify({
            type: "reconnect_with_credentials",
            data: {
              cols: terminal.cols,
              rows: terminal.rows,
              keyPassword: passphrase,
              hostConfig: {
                ...hostConfig,
                keyPassword: passphrase,
              },
            },
          }),
        );
        setShowPassphraseDialog(false);
        setIsConnecting(true);
      }
    }

    function handlePassphraseCancel() {
      setShowPassphraseDialog(false);
      if (onClose) onClose();
    }

    function scheduleNotify(cols: number, rows: number) {
      if (hostConfig.joinShareId) return;
      if (!(cols > 0 && rows > 0)) return;
      pendingSizeRef.current = { cols, rows };
      if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
      notifyTimerRef.current = setTimeout(() => {
        const next = pendingSizeRef.current;
        const last = lastSentSizeRef.current;
        if (!next) return;
        if (last && last.cols === next.cols && last.rows === next.rows) return;
        if (webSocketRef.current?.readyState === WebSocket.OPEN) {
          webSocketRef.current.send(
            JSON.stringify({ type: "resize", data: next }),
          );
          lastSentSizeRef.current = next;
        }
      }, DEBOUNCE_MS);
    }

    function formatTerminalOutput(output: string): string {
      const alternateScreen = updateAlternateScreenMode(
        output,
        alternateScreenModeRef.current,
      );
      alternateScreenModeRef.current = alternateScreen.isActive;

      // Must run for every chunk, including ones we go on to skip, or the
      // control-string state stops tracking the stream.
      const controlString = updateControlStringMode(
        output,
        controlStringModeRef.current,
      );
      controlStringModeRef.current = controlString.isActive;
      const redrawing = redrawGuardRef.current(output);

      const syntaxHighlightingEnabled =
        termSettingsRef.current.syntaxHighlighting !== false;
      if (
        !syntaxHighlightingEnabled ||
        alternateScreen.sawSequence ||
        alternateScreen.isActive ||
        controlString.wasActive ||
        controlString.isActive ||
        redrawing
      ) {
        return output;
      }

      return highlightTerminalOutput(
        output,
        termSettingsRef.current.syntaxHighlightingOptions,
      );
    }

    function applyLocalEchoToOutput(output: string): string {
      const alternateScreen = updateAlternateScreenMode(
        output,
        alternateScreenModeRef.current,
      );
      if (
        alternateScreenModeRef.current ||
        alternateScreen.isActive ||
        alternateScreen.sawSequence
      ) {
        if (!alternateScreenModeRef.current && alternateScreen.isActive) {
          localEchoRef.current?.reset();
        }
        return output;
      }
      return localEchoRef.current?.handleOutput(output) ?? output;
    }

    async function resolvePasswordForPrompt(isSudoPrompt: boolean) {
      const sudoPassword = hostConfig.sudoPassword as string | undefined;
      let passwordToFill = isSudoPrompt
        ? sudoPassword || hostConfig.password
        : hostConfig.password || sudoPassword;

      if (!passwordToFill && hostConfig.id) {
        // A framed view never gets saved passwords; the backend fills them.
        const lookup = (field: "password" | "sudoPassword") =>
          getHostPassword(hostConfig.id!, field).catch(() => null);
        passwordToFill = isSudoPrompt
          ? (await lookup("sudoPassword")) ||
            (await lookup("password")) ||
            undefined
          : (await lookup("password")) ||
            (await lookup("sudoPassword")) ||
            undefined;
      }

      return passwordToFill;
    }

    /** Asks the backend to type the saved password at the waiting prompt. */
    function requestServerFill(isSudoPrompt: boolean): Promise<boolean> {
      const socket = webSocketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return Promise.resolve(false);
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          fillWaitersRef.current = fillWaitersRef.current.filter(
            (waiter) => waiter !== done,
          );
          resolve(false);
        }, 5000);
        const done = (ok: boolean) => {
          clearTimeout(timer);
          resolve(ok);
        };
        fillWaitersRef.current.push(done);
        socket.send(
          JSON.stringify({
            type: "fill_password",
            kind: isSudoPrompt ? "sudo" : "login",
          }),
        );
      });
    }

    function maybeOfferPasswordFill(strippedData: string) {
      if (termSettingsRef.current.passwordPromptAutoFill === false) return;

      // PTY output can split a short prompt like "[sudo] password for user: "
      // across multiple WebSocket chunks, so match against a rolling buffer
      // of recent output rather than each chunk in isolation.
      const buffered = (passwordPromptBufferRef.current + strippedData).slice(
        -200,
      );
      passwordPromptBufferRef.current = buffered;

      if (!endsInPasswordPrompt(buffered)) return;

      const suUser = suTargetUser(lastCommandRef.current);
      if (suUser !== null) {
        offerSuPasswordFill(suUser);
        return;
      }

      const isSudoPrompt = isSudoPromptOutput(buffered, lastCommandRef.current);

      // Sudo autofill is opt-in: the saved sudo password must not be sent
      // to a privilege-escalation prompt unless the host explicitly enables it.
      if (isSudoPrompt && !termSettingsRef.current.sudoPasswordAutoFill) {
        return;
      }

      const hasStoredPassword =
        hostConfig.sudoPassword ||
        hostConfig.password ||
        hostConfig.hasSudoPassword ||
        hostConfig.hasPassword;
      // Cores before 26.11.1 leave the has* flags off plugin hosts, so look
      // the password up instead of assuming there is none.
      const flagsMissing =
        hostConfig.hasPassword === undefined &&
        hostConfig.hasSudoPassword === undefined &&
        !!hostConfig.id;
      if (
        (!hasStoredPassword && !flagsMissing) ||
        passwordPromptShownRef.current
      )
        return;

      passwordPromptShownRef.current = true;
      passwordPromptBufferRef.current = "";

      void (async () => {
        if (
          !hasStoredPassword &&
          !(await resolvePasswordForPrompt(isSudoPrompt))
        ) {
          passwordPromptShownRef.current = false;
          return;
        }
        offerPasswordFill(isSudoPrompt);
      })();
    }

    function offerPasswordFill(isSudoPrompt: boolean) {
      void confirm({
        title: t("terminal.passwordPromptFillTitle"),
        confirmLabel: t("common.confirm"),
        cancelLabel: t("common.cancel"),
        destructive: false,
      }).then((ok) => {
        if (ok)
          void (async () => {
            const passwordToFill = await resolvePasswordForPrompt(isSudoPrompt);
            if (!passwordToFill) {
              await requestServerFill(isSudoPrompt);
            } else if (
              webSocketRef.current &&
              webSocketRef.current.readyState === WebSocket.OPEN
            ) {
              webSocketRef.current.send(
                JSON.stringify({
                  type: "input",
                  data: passwordToFill + "\n",
                }),
              );
            }
            setTimeout(() => {
              passwordPromptShownRef.current = false;
            }, 3000);
          })();
        return ok;
      });
      setTimeout(() => {
        passwordPromptShownRef.current = false;
      }, 15000);
    }

    /**
     * A su prompt wants the target user's password, never the login one. It is
     * offered only when the host turns this on and a saved host with the same
     * address logs in as that user.
     */
    function offerSuPasswordFill(suUser: string) {
      if (!termSettingsRef.current.suPasswordAutoFill) return;
      if (passwordPromptShownRef.current) return;
      const match = savedHostsRef.current.find(
        (saved) =>
          saved.ip === hostConfig.ip &&
          saved.username === suUser &&
          Number.isFinite(Number(saved.id)),
      );
      if (!match) return;

      passwordPromptShownRef.current = true;
      passwordPromptBufferRef.current = "";
      void confirm({
        title: t("terminal.suPasswordFillTitle", { user: suUser }),
        confirmLabel: t("common.confirm"),
        cancelLabel: t("common.cancel"),
        destructive: false,
      }).then((ok) => {
        if (ok)
          void (async () => {
            const password = await getHostPassword(
              Number(match.id),
              "password",
            ).catch(() => null);
            if (
              password &&
              webSocketRef.current &&
              webSocketRef.current.readyState === WebSocket.OPEN
            ) {
              webSocketRef.current.send(
                JSON.stringify({ type: "input", data: password + "\n" }),
              );
            }
          })();
        setTimeout(() => {
          passwordPromptShownRef.current = false;
        }, 3000);
        return ok;
      });
    }

    function reconnectTerminal() {
      isUnmountingRef.current = false;
      shouldNotReconnectRef.current = false;
      isReconnectingRef.current = false;
      isConnectingRef.current = false;
      reconnectAttempts.current = 0;
      wasDisconnectedBySSH.current = false;
      wasConnectedRef.current = false;
      updateConnectionError(null);
      setShowDisconnectedOverlay(false);
      if (terminal) {
        terminal.clear();
        const cols = terminal.cols;
        const rows = terminal.rows;
        connectToHost(cols, rows);
      }
    }

    const findOptions = useMemo(
      () => ({
        caseSensitive: searchCaseSensitive,
        wholeWord: searchWholeWord,
        regex: searchRegex,
      }),
      [searchCaseSensitive, searchWholeWord, searchRegex],
    );

    const extraToolsRef = useRef<ToolEntry[]>([]);
    const terminalHandle = useMemo(
      (): TerminalHandle => ({
        disconnect: () => {
          isUnmountingRef.current = true;
          shouldNotReconnectRef.current = true;
          isReconnectingRef.current = false;
          if (pingIntervalRef.current) {
            clearInterval(pingIntervalRef.current);
            pingIntervalRef.current = null;
          }
          if (pongTimeoutRef.current) {
            clearTimeout(pongTimeoutRef.current);
            pongTimeoutRef.current = null;
          }
          if (reconnectTimeoutRef.current) {
            clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = null;
          }
          if (connectionTimeoutRef.current) {
            clearTimeout(connectionTimeoutRef.current);
            connectionTimeoutRef.current = null;
          }
          if (totpTimeoutRef.current) {
            clearTimeout(totpTimeoutRef.current);
            totpTimeoutRef.current = null;
          }
          if (browserSignInTimeoutRef.current) {
            clearTimeout(browserSignInTimeoutRef.current);
            browserSignInTimeoutRef.current = null;
          }
          if (webSocketRef.current?.readyState === WebSocket.OPEN) {
            webSocketRef.current.send(JSON.stringify({ type: "disconnect" }));
          }
          sessionIdRef.current = null;
          webSocketRef.current?.close();
          setIsConnected(false);
          setIsConnecting(false);
        },
        reconnect: reconnectTerminal,
        reconnectIfDisconnected: () => {
          if (
            !terminal ||
            isConnected ||
            isUnmountingRef.current ||
            isConnectingRef.current ||
            isReconnectingRef.current ||
            reconnectTimeoutRef.current !== null
          )
            return false;
          reconnectTerminal();
          return true;
        },
        isConnected: () => isConnected,
        connectedSince: () =>
          isConnected ? connectedAtRef.current : undefined,
        delay: () => {
          const ws = webSocketRef.current;
          if (!isConnected || ws?.readyState !== 1)
            return Promise.resolve(undefined);
          const id = ++delayIdRef.current;
          const start = performance.now();
          return new Promise<number | undefined>((resolve) => {
            const timer = setTimeout(() => {
              delayWaitersRef.current.delete(id);
              resolve(undefined);
            }, 6000);
            delayWaitersRef.current.set(id, (sshMs) => {
              clearTimeout(timer);
              resolve(
                sshMs === null
                  ? undefined
                  : Math.round(performance.now() - start),
              );
            });
            ws.send(JSON.stringify({ type: "ping", data: { id } }));
          });
        },
        fit: () => {
          if (!fitAddonRef.current || !terminal || isFittingRef.current) return;
          isFittingRef.current = true;
          try {
            fitTerminal();
            if (terminal.cols > 0 && terminal.rows > 0) {
              const lastSize = lastFittedSizeRef.current;
              if (
                !lastSize ||
                lastSize.cols !== terminal.cols ||
                lastSize.rows !== terminal.rows
              ) {
                scheduleNotify(terminal.cols, terminal.rows);
                lastFittedSizeRef.current = {
                  cols: terminal.cols,
                  rows: terminal.rows,
                };
              }
            }
            setIsFitted(true);
          } finally {
            isFittingRef.current = false;
          }
        },
        focus: () => terminal?.focus(),
        sendInput: (data: string) => {
          if (webSocketRef.current?.readyState === 1) {
            webSocketRef.current.send(JSON.stringify({ type: "input", data }));
          }
        },
        typeInput: (data: string) => sendUserInput(data),
        injectInput: (data: string) => {
          if (webSocketRef.current?.readyState !== 1) return;
          trackInput(data);
          const tabId = sessionTabIdRef.current;
          if (tabId) noteWatchInput(tabId);
          webSocketRef.current.send(JSON.stringify({ type: "input", data }));
        },
        subscribeOutput: (listener: (data: string) => void) => {
          outputListenersRef.current.add(listener);
          return () => outputListenersRef.current.delete(listener);
        },
        paste: (text: string, options?: { mirror?: boolean }) => {
          // terminal.paste comes back through onData right away.
          suppressMirrorRef.current = !options?.mirror;
          try {
            terminal?.paste(text);
          } finally {
            suppressMirrorRef.current = false;
          }
        },
        notifyResize: () => {
          try {
            const cols = terminal?.cols ?? undefined;
            const rows = terminal?.rows ?? undefined;
            if (typeof cols === "number" && typeof rows === "number") {
              scheduleNotify(cols, rows);
              hardRefresh();
            }
          } catch (error) {
            console.error("Terminal operation failed:", error);
          }
        },
        refresh: () => hardRefresh(),
        getApplicationCursorKeysMode: () =>
          terminal?.modes?.applicationCursorKeysMode ?? false,
        // What the tab menu's share entry needs, read at call time.
        extraTools: () => extraToolsRef.current,
        getShareTarget: () => slotApiRef.current?.getShareTarget() ?? null,
        openSidePanel: (panelId: string, props?: Record<string, unknown>) =>
          setDock({ id: panelId, props: props ?? {} }),
        openFileManager: () => openFilesAtCwd(),
        // Asks the server for the shell's working directory.
        getCwd: () => requestCwd(),
        getInputModes: () => ({
          applicationCursor:
            terminal?.modes?.applicationCursorKeysMode ?? false,
          bracketedPaste: terminal?.modes?.bracketedPasteMode ?? false,
          backspace:
            termSettingsRef.current.backspaceMode === "control-h"
              ? "control-h"
              : "normal",
        }),
        isAtPasswordPrompt: () => passwordInputRef.current,
        fillPassword: () => fillPasswordAtPrompt(),
        readBufferLines: () =>
          terminal ? readXtermLines(terminal.buffer.active) : [],
        getSelection: () => terminal?.getSelection() ?? "",
        revealLines: (firstRow: number, lastRow: number) => {
          if (!terminal) return;
          terminal.scrollToLine(firstRow);
          terminal.selectLines(firstRow, lastRow);
        },
        clearScrollback: () => {
          terminal?.clearSelection();
          terminal?.clear();
        },
        resetDisplay: () => {
          terminal?.reset();
          hardRefresh();
        },
        openTool: (view: TerminalToolView) => openToolView(view),
      }),
      [isConnected, terminal, sendUserInput],
    );
    useImperativeHandle(ref, () => terminalHandle, [terminalHandle]);

    function openToolView(view: TerminalToolView) {
      if (view === "find" || view === "findAll") {
        setSearchAllTerminals(view === "findAll");
        openSearch();
      } else if (view === "watch") {
        setShowWatch(true);
      } else if (view === "sendKey") {
        setCustomKey("");
        setCustomKeyOpen(true);
      } else {
        void confirm({
          title: t("terminalTools.fix.resetShellTitle"),
          description: t("terminalTools.fix.resetShellDescription"),
          confirmLabel: t("terminalTools.fix.resetShell"),
          cancelLabel: t("common.cancel"),
          destructive: false,
        }).then((ok) => {
          if (ok) sendUserInput("stty sane; reset\r");
          return ok;
        });
      }
    }

    /**
     * What the Fill password tool does. It answers only a prompt that is on
     * screen, and a su prompt only with the password of a saved host that logs
     * in as that user, never the login password.
     */
    async function fillPasswordAtPrompt(): Promise<PasswordFillResult> {
      if (!passwordInputRef.current) return "no-prompt";
      const suUser = suTargetUser(lastCommandRef.current);
      let password: string | null | undefined;
      if (suUser !== null) {
        const match = savedHostsRef.current.find(
          (saved) =>
            saved.ip === hostConfig.ip &&
            saved.username === suUser &&
            Number.isFinite(Number(saved.id)),
        );
        password = match
          ? await getHostPassword(Number(match.id), "password").catch(
              () => null,
            )
          : null;
      } else {
        const isSudo = isSudoPromptOutput(
          outputTailRef.current,
          lastCommandRef.current,
        );
        password = await resolvePasswordForPrompt(isSudo);
        if (!password) {
          return (await requestServerFill(isSudo)) ? "filled" : "no-password";
        }
      }
      if (!password) return "no-password";
      // The prompt may have gone while the password loaded.
      if (
        !passwordInputRef.current ||
        webSocketRef.current?.readyState !== WebSocket.OPEN
      ) {
        return "no-prompt";
      }
      webSocketRef.current.send(
        JSON.stringify({ type: "input", data: password + "\n" }),
      );
      return "filled";
    }

    function requestCwd(): Promise<string | null> {
      const socket = webSocketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          cwdWaitersRef.current = cwdWaitersRef.current.filter(
            (waiter) => waiter !== done,
          );
          resolve(null);
        }, 4000);
        const done = (path: string) => {
          clearTimeout(timer);
          resolve(path);
        };
        cwdWaitersRef.current.push(done);
        socket.send(JSON.stringify({ type: "get_cwd" }));
      });
    }

    function openFilesAtCwd() {
      if (webSocketRef.current?.readyState === WebSocket.OPEN) {
        webSocketRef.current.send(JSON.stringify({ type: "get_cwd" }));
      } else {
        onOpenFileManager?.("/");
      }
    }

    function attemptReconnection() {
      if (
        isUnmountingRef.current ||
        shouldNotReconnectRef.current ||
        isReconnectingRef.current ||
        isConnectingRef.current ||
        wasDisconnectedBySSH.current ||
        reconnectTimeoutRef.current !== null
      ) {
        return;
      }

      if (reconnectAttempts.current >= maxReconnectAttempts) {
        setIsConnecting(false);
        keepScrollbackRef.current = false;
        shouldNotReconnectRef.current = true;
        setShowDisconnectedOverlay(true);
        addLog({
          type: "error",
          stage: "connection",
          message: t("terminal.maxReconnectAttemptsReached"),
        });
        return;
      }

      isReconnectingRef.current = true;

      if (
        terminal &&
        !isAttachingSessionRef.current &&
        !keepScrollbackRef.current
      ) {
        terminal.clear();
      }

      reconnectAttempts.current++;

      addLog({
        type: "info",
        stage: "connection",
        message: t("terminal.reconnecting", {
          attempt: reconnectAttempts.current,
          max: maxReconnectAttempts,
        }),
      });

      const delay = Math.min(
        2000 * Math.pow(2, reconnectAttempts.current - 1),
        8000,
      );

      reconnectTimeoutRef.current = setTimeout(() => {
        reconnectTimeoutRef.current = null;

        if (
          isUnmountingRef.current ||
          shouldNotReconnectRef.current ||
          wasDisconnectedBySSH.current
        ) {
          isReconnectingRef.current = false;
          return;
        }

        if (reconnectAttempts.current > maxReconnectAttempts) {
          isReconnectingRef.current = false;
          return;
        }

        if (terminal && hostConfig) {
          if (!isAttachingSessionRef.current && !keepScrollbackRef.current) {
            terminal.clear();
          }
          const cols = terminal.cols;
          const rows = terminal.rows;
          connectToHost(cols, rows);
        }

        isReconnectingRef.current = false;
      }, delay);
    }

    async function connectToHost(cols: number, rows: number) {
      if (isConnectingRef.current) {
        return;
      }

      if (asksForUsername(hostConfig.username) && !askedUsernameRef.current) {
        setUsernameDraft(recentUsernames(hostConfig.id)[0] ?? "");
        setAskingUsername(true);
        return;
      }

      isConnectingRef.current = true;
      connectionAttemptIdRef.current++;
      wasConnectedRef.current = false;

      if (!isReconnectingRef.current) {
        reconnectAttempts.current = 0;
        shouldNotReconnectRef.current = false;
      }

      let baseWsUrl: string;
      let wsProtocols: string[] = [];
      let outboundHostConfig = hostConfig;

      {
        const origin = isElectron()
          ? await resolveConnectionOrigin({
              connectionOrigin: hostConfig.connectionOrigin as
                "local" | "remote" | null | undefined,
            })
          : "local";
        sessionOriginRef.current = origin === "remote" ? "remote" : "local";
        const resolvedUrl = await pluginWsUrl("ssh-terminal", "/terminal", {
          origin,
        });
        if (!resolvedUrl) {
          setIsConnected(false);
          setIsConnecting(false);
          updateConnectionError(t("errors.remoteServerRequired"));
          isConnectingRef.current = false;
          return;
        }
        if (isElectron() && origin === "local") {
          try {
            outboundHostConfig = await hydrateLocalSharedHostAuth(hostConfig);
          } catch (error) {
            const message = getErrorMessage(
              error,
              t("terminal.sharedAuthLoadFailed"),
            );
            setIsConnected(false);
            setIsConnecting(false);
            updateConnectionError(message);
            addLog({ type: "error", stage: "auth", message });
            isConnectingRef.current = false;
            return;
          }
        }
        baseWsUrl = resolvedUrl.url;
        wsProtocols = resolvedUrl.protocols;
      }
      if (askedUsernameRef.current) {
        outboundHostConfig = {
          ...outboundHostConfig,
          username: askedUsernameRef.current,
        };
      }

      if (
        webSocketRef.current &&
        webSocketRef.current.readyState !== WebSocket.CLOSED
      ) {
        terminalInputDisposableRef.current?.dispose();
        terminalInputDisposableRef.current = null;
        webSocketRef.current.close();
      }

      if (pingIntervalRef.current) {
        clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = null;
      }
      if (connectionTimeoutRef.current) {
        clearTimeout(connectionTimeoutRef.current);
        connectionTimeoutRef.current = null;
      }

      const ws = new WebSocket(baseWsUrl, wsProtocols);
      webSocketRef.current = ws;
      connectMessagesRef.current = [];
      zmodemRef.current?.attach({
        send: (message) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(message));
          }
        },
        write: (bytes) => terminal.write(bytes),
      });
      wasDisconnectedBySSH.current = false;
      updateConnectionError(null);
      shouldNotReconnectRef.current = false;
      isReconnectingRef.current = false;
      setIsConnecting(true);

      setupWebSocketListeners(ws, cols, rows, outboundHostConfig);
    }

    function setupWebSocketListeners(
      ws: WebSocket,
      cols: number,
      rows: number,
      outboundHostConfig: TerminalHostConfig,
    ) {
      const flowAcker = createFlowAcker((chars) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "ack", data: chars }));
        }
      });
      ws.addEventListener("open", () => {
        // Before anything else, so the server counts every chunk it sends.
        ws.send(JSON.stringify({ type: "flow_control" }));
        alternateScreenModeRef.current = false;
        controlStringModeRef.current = false;
        connectionTimeoutRef.current = setTimeout(() => {
          if (
            !isConnected &&
            !totpRequired &&
            !isPasswordPrompt &&
            connectTimeoutHoldsRef.current === 0 &&
            !connectionErrorRef.current
          ) {
            if (terminal) {
              terminal.clear();
            }
            const timeoutMessage = t("terminal.connectionTimeout");
            updateConnectionError(timeoutMessage);
            addLog({
              type: "error",
              stage: "connection",
              message: timeoutMessage,
            });
            if (webSocketRef.current) {
              webSocketRef.current.close();
            }
            if (reconnectAttempts.current > 0) {
              attemptReconnection();
            } else {
              setIsConnecting(false);
              shouldNotReconnectRef.current = true;
            }
          }
        }, 35000);

        currentHostIdRef.current = hostConfig.id;
        currentHostConfigRef.current = hostConfig;

        // A restored tab attaches to its saved session once. After that, a
        // reconnect attaches to the live session it already has instead of
        // logging in to the host again; a gone session answers sessionExpired
        // and the tab then connects fresh.
        const restoredSessionId =
          pendingRestoredSessionIdRef.current ?? sessionIdRef.current;
        pendingRestoredSessionIdRef.current = null;

        if (hostConfig.joinShareId) {
          isAttachingSessionRef.current = true;

          ws.send(
            JSON.stringify({
              type: "joinSharedSession",
              data: {
                shareId: hostConfig.joinShareId,
                tabInstanceId: hostConfig.instanceId,
              },
            }),
          );
        } else if (restoredSessionId) {
          sessionIdRef.current = restoredSessionId;
          isAttachingSessionRef.current = true;

          ws.send(
            JSON.stringify({
              type: "attachSession",
              data: {
                sessionId: restoredSessionId,
                cols,
                rows,
                tabInstanceId: hostConfig.instanceId,
                zmodem: termUserRef.current.zmodem,
              },
            }),
          );
        } else {
          isAttachingSessionRef.current = false;
          // clear() preserves mouse modes from a dead tmux client. A fresh
          // shell must opt in again; keep scrollback and live attaches intact.
          terminal.write("\x1b[?9;1000;1002;1003;1006;1016l");
          ws.send(
            JSON.stringify({
              type: "connectToHost",
              data: {
                cols,
                rows,
                hostConfig: outboundHostConfig,
                initialPath,
                executeCommand,
                tmuxAttachSession,
                tmuxReattach: tmuxReattachRef.current ?? undefined,
                zmodem: termUserRef.current.zmodem,
              },
            }),
          );
        }
        terminalInputDisposableRef.current?.dispose();
        localEchoRef.current = new TerminalLocalEcho(
          resolveLocalEchoMode(termSettingsRef.current.localEcho),
        );
        terminalInputDisposableRef.current = terminal.onData((data) => {
          if (sessionEndedRef.current) {
            if (data === "\r") reconnectAfterEndRef.current();
            return;
          }
          if (ws.readyState !== WebSocket.OPEN) return;
          uploadedPathInput.userTyped(data);
          if (data === "\r" || data === "\n") {
            const currentCmd = getCurrentCommand().trim();
            const termixMatch = currentCmd.match(/^termix\s+(.+)$/);
            if (termixMatch && onOpenFileInEditor) {
              const filePath = termixMatch[1].trim();
              trackInput(data);
              clearAutosuggestion();
              terminal.write("\r\n");
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: "open_file_in_editor",
                    path: filePath,
                  }),
                );
              }
              return;
            }
          }
          trackInput(data);
          const predicted = alternateScreenModeRef.current
            ? ""
            : localEchoRef.current?.handleInput(data);
          if (predicted) terminal.write(predicted);

          const resetsCurrentCommand =
            data === "\r" ||
            data === "\n" ||
            data.includes("\x03") ||
            data.includes("\x04") ||
            data.includes("\x15");
          const isCursorNavigation = data.includes("\x1b");
          const isCommandEdit =
            data.includes("\x08") ||
            data.includes("\x7f") ||
            Array.from(data).some((char) => {
              const charCode = char.charCodeAt(0);
              return charCode >= 32 && charCode <= 126;
            });

          if (resetsCurrentCommand) {
            autosuggestionSuppressedRef.current = false;
            clearAutosuggestion();
          } else if (isCursorNavigation) {
            autosuggestionSuppressedRef.current = true;
            clearAutosuggestion();
          } else if (isCommandEdit) {
            // Don't recompute here - cursorX isn't updated until the
            // server echoes the input back and it's written to the
            // terminal (see the "data" message handler below). Recomputing
            // now reads a stale cursor position and misplaces the ghost text.
            clearAutosuggestion();
          }

          ws.send(JSON.stringify({ type: "input", data }));
          mirrorInput(data);
        });

        pongReceivedRef.current = true;
        pingIntervalRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            if (!pongReceivedRef.current) {
              console.warn(
                "[WebSocket] Pong timeout - connection appears dead, closing",
              );
              ws.close();
              return;
            }
            pongReceivedRef.current = false;
            ws.send(JSON.stringify({ type: "ping" }));
          }
        }, 30000);
      });

      ws.addEventListener("message", (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "zdata") {
            if (typeof msg.data === "string") zmodemRef.current?.feed(msg.data);
            return;
          }
          if (msg.type !== "data" && msg.type !== "pong") {
            emitSessionMessage(msg);
          }
          if (msg.type === "pong") {
            pongReceivedRef.current = true;
            if (typeof msg.id === "number") {
              const waiter = delayWaitersRef.current.get(msg.id);
              delayWaitersRef.current.delete(msg.id);
              waiter?.(typeof msg.sshMs === "number" ? msg.sshMs : null);
            }
            return;
          }
          if (msg.type === "fill_password_result") {
            fillWaitersRef.current.shift()?.(msg.ok === true);
            return;
          }
          if (msg.type === "resized") {
            applySharedSize(msg);
          } else if (msg.type === "data") {
            if (typeof msg.data === "string") {
              outputListenersRef.current.forEach((listener) =>
                listener(msg.data),
              );
              if (showAutocompleteRef.current) {
                showAutocompleteRef.current = false;
                setShowAutocomplete(false);
                setAutocompleteSuggestions([]);
                currentAutocompleteCommand.current = "";
              }

              const output = applyLocalEchoToOutput(msg.data);
              const drawnChars = msg.data.length;
              terminal.write(formatTerminalOutput(output), () =>
                flowAcker.drawn(drawnChars),
              );
              scheduleAutosuggestionUpdate();
              // Strip ANSI escape codes before testing, newer sudo versions (Ubuntu 26.04+)
              // emit colored prompts with embedded escape sequences that break the regex.
              const strippedData = stripAnsi(msg.data);
              outputTailRef.current = (
                outputTailRef.current + strippedData
              ).slice(-200);
              passwordInputRef.current = isWaitingAtPasswordPrompt(
                outputTailRef.current,
              );
              if (sessionTabIdRef.current) {
                reportPasswordPrompt(
                  sessionTabIdRef.current,
                  passwordInputRef.current,
                );
              }
              maybeOfferPasswordFill(strippedData);
            } else {
              const stringData = String(msg.data);
              const output = applyLocalEchoToOutput(stringData);
              terminal.write(formatTerminalOutput(output));
              scheduleAutosuggestionUpdate();
            }
          } else if (msg.type === "recording") {
            setIsRecording(msg.active !== false);
          } else if (msg.type === "access_required") {
            const errorMessage = msg.message || t("terminal.unknownError");
            dismissMfaPrompt();
            addLog({ type: "error", stage: "auth", message: errorMessage });
            keepScrollbackRef.current = false;
            setAccessRequestTab(
              typeof msg.requestTab === "string" ? msg.requestTab : null,
            );
            setAccessRequestVerify(msg.requestKind === "verify");
            updateConnectionError(errorMessage);
            setIsConnecting(false);
            shouldNotReconnectRef.current = true;
            webSocketRef.current?.close();
            return;
          } else if (msg.type === "error") {
            const errorMessage = msg.message || t("terminal.unknownError");
            dismissMfaPrompt();

            addLog({
              type: "error",
              stage: "connection",
              message: errorMessage,
            });

            if (
              errorMessage.toLowerCase().includes("connection") ||
              errorMessage.toLowerCase().includes("timeout") ||
              errorMessage.toLowerCase().includes("network")
            ) {
              if (keepScrollbackRef.current && !isUnmountingRef.current) {
                // The host is still unreachable; try again after the backoff.
                isConnectingRef.current = false;
                wasDisconnectedBySSH.current = false;
                attemptReconnection();
                return;
              }
              updateConnectionError(errorMessage);
              setIsConnected(false);
              if (terminal) {
                terminal.clear();
              }
              setIsConnecting(false);
              wasDisconnectedBySSH.current = false;
              return;
            }

            if (
              (errorMessage.toLowerCase().includes("auth") &&
                errorMessage.toLowerCase().includes("failed")) ||
              errorMessage.toLowerCase().includes("permission denied") ||
              (errorMessage.toLowerCase().includes("invalid") &&
                (errorMessage.toLowerCase().includes("password") ||
                  errorMessage.toLowerCase().includes("key"))) ||
              errorMessage.toLowerCase().includes("incorrect password")
            ) {
              keepScrollbackRef.current = false;
              updateConnectionError(errorMessage);
              setIsConnecting(false);
              shouldNotReconnectRef.current = true;
              if (webSocketRef.current) {
                webSocketRef.current.close();
              }
              return;
            }

            updateConnectionError(errorMessage);
            setIsConnecting(false);
          } else if (msg.type === "connected") {
            dismissMfaPrompt();
            connectedAtRef.current = Date.now();
            if (keepScrollbackRef.current) {
              keepScrollbackRef.current = false;
              reconnectAttempts.current = 0;
            }
            wasConnectedRef.current = true;
            setIsConnected(true);
            setIsConnecting(false);
            isConnectingRef.current = false;
            updateConnectionError(null);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
            if (reconnectAttempts.current > 0) {
              addLog({
                type: "success",
                stage: "connection",
                message: t("terminal.reconnected"),
              });
            } else {
              addLog({
                type: "success",
                stage: "connection",
                message: t("terminal.connected"),
              });
            }
            reconnectAttempts.current = 0;
            isReconnectingRef.current = false;

            logTerminalActivity();

            if (!shouldRunPostConnect(msg)) return;

            setTimeout(async () => {
              const settings = termSettingsRef.current;
              const environmentVariables =
                (
                  hostConfig.sshOptions as
                    | {
                        environmentVariables?: { key: string; value: string }[];
                      }
                    | null
                    | undefined
                )?.environmentVariables ?? [];

              if (environmentVariables.length > 0) {
                for (const envVar of environmentVariables) {
                  if (envVar.key && envVar.value && ws.readyState === 1) {
                    ws.send(
                      JSON.stringify({
                        type: "input",
                        data: `export ${envVar.key}="${envVar.value}"\n`,
                      }),
                    );
                  }
                }
              }

              // The snippets plugin owns a host's startup command; while it
              // is off nothing runs.
              try {
                const startup = await invokeAction(
                  "snippets.startupCommand", // plugin-id-ok: released startup command action
                  settingsHost,
                  {
                    ip: hostConfig.ip,
                    username: hostConfig.username,
                    port: hostConfig.port,
                    name: hostConfig.name,
                  },
                );
                if (typeof startup === "string" && ws.readyState === 1) {
                  ws.send(
                    JSON.stringify({ type: "input", data: startup + "\n" }),
                  );
                }
              } catch (err) {
                console.warn("Failed to run the startup command:", err);
              }

              if (settings.autoMosh && ws.readyState === 1) {
                ws.send(
                  JSON.stringify({
                    type: "input",
                    data: settings.moshCommand + "\n",
                  }),
                );
              }
            }, 100);
          } else if (msg.type === "session_ended") {
            wasDisconnectedBySSH.current = true;
            setIsConnected(false);
            setIsConnecting(false);
            shouldNotReconnectRef.current = true;
            endSession();
          } else if (msg.type === "disconnected") {
            wasDisconnectedBySSH.current = true;
            shouldNotReconnectRef.current = true;
            setIsConnected(false);
            setIsConnecting(false);
            if (msg.graceful) {
              wasConnectedRef.current = false;
              endSession();
            } else if (wasConnectedRef.current) {
              wasConnectedRef.current = false;
              if (
                termSettingsRef.current.autoReconnect &&
                !isUnmountingRef.current
              ) {
                wasDisconnectedBySSH.current = false;
                shouldNotReconnectRef.current = false;
                reconnectAttempts.current = 0;
                keepScrollbackRef.current = true;
                terminal?.write(
                  `
[2m${t("terminal.autoReconnecting")}[0m
`,
                );
                attemptReconnection();
              } else {
                setShowDisconnectedOverlay(true);
              }
            } else if (!connectionErrorRef.current) {
              updateConnectionError(
                msg.message || t("terminal.connectionRejected"),
              );
            }
          } else if (msg.type === "totp_required") {
            setTotpRequired(true);
            setTotpPrompt(msg.prompt || t("terminal.totpCodeLabel"));
            setIsPasswordPrompt(false);
            setMfaPromptMode("totp");
            setMfaWaiting(false);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
            if (totpTimeoutRef.current) {
              clearTimeout(totpTimeoutRef.current);
            }
            totpTimeoutRef.current = setTimeout(() => {
              setTotpRequired(false);
              if (webSocketRef.current) {
                webSocketRef.current.close();
              }
            }, 180000);
          } else if (msg.type === "totp_retry") {
            // Existing prompt remains visible while the backend asks for another code.
            setMfaWaiting(false);
          } else if (msg.type === "password_required") {
            const promptText: string = msg.prompt || "";
            // The backend says whether this is a confirm-only push. Older
            // servers don't, so fall back to the prompt text. A menu such as
            // "Choose [1] Push, or [2] TOTP:" needs a text field instead.
            const pushPromptPattern =
              /press enter.*(push|send)|push notification|authentication by phone/i;
            const isPush =
              typeof msg.isPush === "boolean"
                ? msg.isPush
                : pushPromptPattern.test(promptText);
            const isMenu = !isPush && msg.echo === true;
            const mode: "menu" | "push" | "password" = isPush
              ? "push"
              : isMenu
                ? "menu"
                : "password";

            setTotpRequired(true);
            setTotpPrompt(promptText || t("common.password"));
            setIsPasswordPrompt(true);
            setMfaPromptMode(mode);
            setMfaWaiting(false);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
            if (totpTimeoutRef.current) {
              clearTimeout(totpTimeoutRef.current);
            }
            totpTimeoutRef.current = setTimeout(
              () => {
                setTotpRequired(false);
                if (webSocketRef.current) {
                  webSocketRef.current.close();
                }
              },
              isPush ? 300000 : 180000,
            );
          } else if (
            msg.kind === "browser" &&
            typeof msg.type === "string" &&
            msg.type.endsWith("_auth_required")
          ) {
            setBrowserSignIn({
              id: msg.type.slice(0, -"_auth_required".length),
              label: typeof msg.label === "string" ? msg.label : "",
              url: msg.url || "",
              code: msg.securityKey || "",
            });
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
            if (browserSignInTimeoutRef.current) {
              clearTimeout(browserSignInTimeoutRef.current);
            }
            browserSignInTimeoutRef.current = setTimeout(() => {
              setBrowserSignIn(null);
              if (webSocketRef.current) {
                webSocketRef.current.close();
              }
            }, 300000);
          } else if (msg.type === "keyboard_interactive_available") {
            setKeyboardInteractiveDetected(true);
            setIsConnecting(false);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else if (msg.type === "auth_method_not_available") {
            // Any other reason shows the plain "authentication required" text.
            setAuthDialogReason(
              msg.reason === "missing_secret"
                ? ("required" as "no_keyboard")
                : "no_keyboard",
            );
            setShowAuthDialog(true);
            setIsConnecting(false);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else if (msg.type === "cwd") {
            const waiter = cwdWaitersRef.current.shift();
            if (waiter) waiter(msg.path as string);
            else onOpenFileManager?.(msg.path as string);
          } else if (msg.type === "open_file_in_editor") {
            onOpenFileInEditor?.(msg.path as string);
          } else if (msg.type === "passphrase_required") {
            setShowPassphraseDialog(true);
            setIsConnecting(false);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else if (msg.type === "host_key_verification_required") {
            setHostKeyVerification({
              isOpen: true,
              scenario: "new",
              data: msg.data,
            });
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else if (msg.type === "host_key_changed") {
            setHostKeyVerification({
              isOpen: true,
              scenario: "changed",
              data: msg.data,
            });
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
          } else if (msg.type === "sessionCreated") {
            sessionIdRef.current = msg.sessionId;
            onSessionReady?.(msg.sessionId);
            if (hostConfig.instanceId) {
              patchOpenTab(hostConfig.instanceId!, {
                backendSessionId: msg.sessionId,
              }).catch(() => {});
            }
          } else if (msg.type === "sessionAttached") {
            isAttachingSessionRef.current = false;
            wasConnectedRef.current = true;
            setIsConnected(true);
            setIsConnecting(false);
            isConnectingRef.current = false;
            shouldNotReconnectRef.current = false;
            updateConnectionError(null);
            if (connectionTimeoutRef.current) {
              clearTimeout(connectionTimeoutRef.current);
              connectionTimeoutRef.current = null;
            }
            if (reconnectTimeoutRef.current) {
              clearTimeout(reconnectTimeoutRef.current);
              reconnectTimeoutRef.current = null;
            }
            reconnectAttempts.current = 0;
            isReconnectingRef.current = false;

            logTerminalActivity();

            // A restored tab learns its tmux session here, for the next time
            // it has to log in anew.
            if (msg.tmuxSession === null) {
              tmuxReattachRef.current = null;
            } else if (typeof msg.tmuxSession?.name === "string") {
              tmuxReattachRef.current = rememberTmuxSession(
                tmuxReattachRef.current,
                msg.tmuxSession.name,
                msg.tmuxSession.created,
              );
            }

            addLog({
              type: "success",
              stage: "connection",
              message: t("terminal.reconnected"),
            });
          } else if (msg.type === "sessionExpired") {
            isAttachingSessionRef.current = false;
            sessionIdRef.current = null;
            wasSessionExpiredRef.current = true;
            if (hostConfig.instanceId) {
              patchOpenTab(hostConfig.instanceId!, {
                backendSessionId: null,
              }).catch(() => {});
            }
            if (webSocketRef.current) {
              webSocketRef.current.close();
            }
          } else if (msg.type === "sessionTakenOver") {
            // Another window has the session now. Taking it straight back
            // makes the two windows take it from each other forever.
            sessionIdRef.current = null;
            shouldNotReconnectRef.current = true;
            setIsConnected(false);
            setIsConnecting(false);
            updateConnectionError(t("terminal.sessionTakenOver"));

            addLog({
              type: "warning",
              stage: "connection",
              message: t("terminal.sessionTakenOver"),
            });
            webSocketRef.current?.close();
          } else if (msg.type === "tmux_capture") {
            const pending = captureRequestRef.current;
            if (pending && pending.id === msg.requestId) {
              captureRequestRef.current = null;
              fullCopyRef.current =
                typeof msg.text === "string" && msg.text
                  ? { selection: pending.selection, text: msg.text }
                  : null;
            }
          } else if (msg.type === "tmux_sessions_available") {
            setTmuxSessionPicker({
              sessions: msg.sessions,
            });
          } else if (
            msg.type === "tmux_session_created" ||
            msg.type === "tmux_session_attached"
          ) {
            const sessionName =
              typeof msg.sessionName === "string" ? msg.sessionName : "";
            tmuxSessionNameRef.current = sessionName || "(active)";
            tmuxReattachRef.current = rememberTmuxSession(
              tmuxReattachRef.current,
              sessionName,
              msg.created,
            );
            setIsTmuxAttached(true);
            addLog({
              type: "info",
              stage: "connection",
              message:
                msg.type === "tmux_session_created"
                  ? t("terminal.tmuxSessionCreated", {
                      name: sessionName || "new",
                    })
                  : t("terminal.tmuxSessionAttached", {
                      name: sessionName,
                    }),
            });
          } else if (msg.type === "tmux_unavailable") {
            setTimeout(() => {
              toast.warning(t("terminal.tmuxUnavailable"), {
                duration: 8000,
              });
            }, 500);
            addLog({
              type: "warning",
              stage: "connection",
              message: t("terminal.tmuxUnavailable"),
            });
          } else if (msg.type === "tmux_detached") {
            tmuxSessionNameRef.current = null;
            tmuxReattachRef.current = null;
            setIsTmuxAttached(false);
            toast.info(t("terminal.tmuxDetached"), { duration: 3000 });
          } else if (msg.type === "connection_log") {
            if (msg.data) {
              addLog({
                type: msg.data.level || "info",
                stage: msg.data.stage || "auth",
                message: msg.data.message,
                details: msg.data.details,
              });
            }
          }
        } catch (error) {
          console.error("WebSocket message handler error:", error);
        }
      });

      const currentAttemptId = connectionAttemptIdRef.current;

      ws.addEventListener("close", (event) => {
        flowAcker.dispose();
        if (currentAttemptId !== connectionAttemptIdRef.current) {
          return;
        }

        terminalInputDisposableRef.current?.dispose();
        terminalInputDisposableRef.current = null;

        setIsConnected(false);
        isConnectingRef.current = false;

        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }

        if (pongTimeoutRef.current) {
          clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }

        if (totpTimeoutRef.current) {
          clearTimeout(totpTimeoutRef.current);
          totpTimeoutRef.current = null;
        }

        connectTimeoutHoldsRef.current = 0;
        emitSessionMessage({ type: "session_closed" });

        if (wasSessionExpiredRef.current) {
          wasSessionExpiredRef.current = false;
          const cols = terminal?.cols || 80;
          const rows = terminal?.rows || 24;
          connectToHost(cols, rows);
          return;
        }

        if (event.code === 1006) {
          console.warn(
            "[WebSocket] Abnormal closure detected - attempting reconnection",
          );
          addLog({
            type: "warning",
            stage: "connection",
            message: t("terminal.websocketAbnormalClose"),
          });

          // A failed reconnect attempt never got connected, so
          // wasConnectedRef is false for it too. It keeps backing off;
          // only a tab's first connection stops at the error.
          if (wasConnectedRef.current || reconnectAttempts.current > 0) {
            attemptReconnection();
          } else {
            updateConnectionError(t("terminal.websocketAbnormalClose"));
            setIsConnecting(false);
            // Otherwise the effect that connects a visible tab tries again
            // on the next frame, over and over while the server can't be
            // reached. The error screen has a Reconnect button.
            shouldNotReconnectRef.current = true;
          }
          return;
        }

        if (event.code === 1008) {
          console.error("WebSocket authentication failed:", event.reason);
          const message = t("terminal.sessionExpiredLogin");
          addLog({ type: "error", stage: "auth", message });
          updateConnectionError(message);
          setIsConnecting(false);
          shouldNotReconnectRef.current = true;

          return;
        }

        if (
          !wasConnectedRef.current &&
          !isAttachingSessionRef.current &&
          !keepScrollbackRef.current &&
          event.wasClean &&
          (event.code === 1005 || event.code === 1000)
        ) {
          console.error("[WebSocket] Connection rejected by server");
          addLog({
            type: "error",
            stage: "connection",
            message: t("terminal.connectionRejected"),
          });
          updateConnectionError(t("terminal.connectionRejected"));
          setIsConnecting(false);
          shouldNotReconnectRef.current = true;
          return;
        }

        const shouldAttemptReconnection =
          !wasDisconnectedBySSH.current &&
          !isUnmountingRef.current &&
          !shouldNotReconnectRef.current &&
          !isConnectingRef.current;

        if (shouldAttemptReconnection) {
          wasDisconnectedBySSH.current = false;
          attemptReconnection();
        } else {
          setIsConnecting(false);
        }
      });

      ws.addEventListener("error", (event) => {
        if (currentAttemptId !== connectionAttemptIdRef.current) {
          return;
        }

        console.error("[WebSocket] Error:", event);

        setIsConnected(false);
        isConnectingRef.current = false;
        updateConnectionError(t("terminal.websocketError"));
        if (terminal) {
          terminal.clear();
        }
        setIsConnecting(false);

        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }

        if (totpTimeoutRef.current) {
          clearTimeout(totpTimeoutRef.current);
          totpTimeoutRef.current = null;
        }
      });
    }

    async function writeTextToClipboard(text: string): Promise<boolean> {
      const ok = await copyToClipboard(text);
      if (!ok) toast.error(t("terminal.clipboardWriteFailed"));
      return ok;
    }

    async function readTextFromClipboard(): Promise<string> {
      const text = await readFromClipboard();
      if (!text && window.location.protocol !== "https:" && !isElectron()) {
        toast.error(t("terminal.clipboardHttpWarning"));
      }
      return text;
    }

    const handleSelectCommand = useCallback(
      (command: string) => {
        if (!terminal || !webSocketRef.current) return;

        for (const char of command) sendUserInput(char);

        setTimeout(() => {
          terminal.focus();
        }, 100);
      },
      [terminal, sendUserInput],
    );

    useEffect(() => {
      commandHistoryContext.setOnSelectCommand(handleSelectCommand);
    }, [handleSelectCommand]);

    const handleAutocompleteSelect = useCallback(
      (selectedCommand: string) => {
        if (!webSocketRef.current) return;

        const currentCmd = currentAutocompleteCommand.current;
        const completion = selectedCommand.substring(currentCmd.length);

        for (const char of completion) sendUserInput(char);

        updateCurrentCommand(selectedCommand);

        setShowAutocomplete(false);
        setAutocompleteSuggestions([]);
        currentAutocompleteCommand.current = "";
        clearAutosuggestion();

        setTimeout(() => {
          terminal?.focus();
        }, 50);
      },
      [clearAutosuggestion, terminal, updateCurrentCommand],
    );

    const handleDeleteCommand = useCallback(
      async (command: string) => {
        if (!hostConfig.id) return;

        try {
          await deleteCommandFromHistory(api, hostConfig.id, command);

          setCommandHistory((prev) => {
            const newHistory = prev.filter((cmd) => cmd !== command);
            setCommandHistoryContextRef.current(newHistory);
            return newHistory;
          });

          autocompleteHistory.current = autocompleteHistory.current.filter(
            (cmd) => cmd !== command,
          );
        } catch (error) {
          console.error("Failed to delete command from history:", error);
        }
      },
      [hostConfig.id],
    );

    useEffect(() => {
      commandHistoryContext.setOnDeleteCommand(handleDeleteCommand);
    }, [handleDeleteCommand]);

    // Separate theme and options updates to avoid terminal re-initialization flashes
    useEffect(() => {
      if (!terminal) return;

      const config = termSettingsRef.current;

      const activeTheme = previewTheme || config.theme;
      const themeColors = resolveTermixThemeColors(
        activeTheme,
        appTheme,
        config.customThemeColors,
      );

      const fontFamily = resolveTerminalFontFamily(config.fontFamily);
      void ensureTerminalFontsLoaded(
        config.fontFamily || TERMINAL_FONTS[0].value,
      ).then(() => repaintTerminal(terminal));

      // Resolve the effective font size: a persisted zoom override wins, but if
      // the configured font size itself changed (e.g. user edited it in
      // Settings) drop the override so the new configured value takes effect.
      const effectiveFontSize = readFontSizeOverride() ?? configuredFontSize;

      // Update terminal options individually to avoid re-initialization flashes
      terminal.options.cursorBlink = config.cursorBlink;
      terminal.options.cursorStyle = config.cursorStyle;
      terminal.options.scrollback = config.scrollback;
      terminal.options.fontSize = effectiveFontSize;
      terminalFontSizeRef.current = effectiveFontSize;
      terminal.options.fontFamily = fontFamily;
      terminal.options.rightClickSelectsWord = config.rightClickSelectsWord;
      terminal.options.macOptionIsMeta = config.macOptionIsMeta;
      terminal.options.fastScrollSensitivity = config.fastScrollSensitivity;
      terminal.options.minimumContrastRatio = config.minimumContrastRatio;
      terminal.options.letterSpacing = config.letterSpacing;
      terminal.options.lineHeight = config.lineHeight;
      applyTerminalPadding(terminal, config.padding);

      terminal.options.theme = {
        background: config.backgroundImage
          ? "transparent"
          : themeColors.background,
        foreground: themeColors.foreground,
        cursor: themeColors.cursor,
        cursorAccent: themeColors.cursorAccent,
        selectionBackground: themeColors.selectionBackground,
        selectionForeground: themeColors.selectionForeground,
        black: themeColors.black,
        red: themeColors.red,
        green: themeColors.green,
        yellow: themeColors.yellow,
        blue: themeColors.blue,
        magenta: themeColors.magenta,
        cyan: themeColors.cyan,
        white: themeColors.white,
        brightBlack: themeColors.brightBlack,
        brightRed: themeColors.brightRed,
        brightGreen: themeColors.brightGreen,
        brightYellow: themeColors.brightYellow,
        brightBlue: themeColors.brightBlue,
        brightMagenta: themeColors.brightMagenta,
        brightCyan: themeColors.brightCyan,
        brightWhite: themeColors.brightWhite,
      };

      // Ensure terminal is correctly fitted if font-related options change
      if (fitAddonRef.current && isFitted) {
        performFit();
      }

      // Refresh terminal to apply new theme colors to existing buffer content
      hardRefresh();
    }, [terminal, termSettings, previewTheme, appTheme, isFitted]);

    useEffect(() => {
      if (!terminal || !xtermRef.current) return;

      const config = termSettingsRef.current;

      const fontFamily = resolveTerminalFontFamily(config.fontFamily);
      const fontsLoaded = ensureTerminalFontsLoaded(
        config.fontFamily || TERMINAL_FONTS[0].value,
      );

      const activeTheme = previewTheme || config.theme;
      const themeColors = resolveTermixThemeColors(
        activeTheme,
        appTheme,
        config.customThemeColors,
      );

      // Honor a persisted zoom override for the initial font size too.
      const initialFontSize = readFontSizeOverride() ?? config.fontSize;

      // Set initial options before opening the terminal
      terminal.options = {
        cursorBlink: config.cursorBlink,
        cursorStyle: config.cursorStyle,
        scrollback: config.scrollback,
        fontSize: initialFontSize,
        fontFamily,
        allowTransparency: true, // MUST be set before open()
        convertEol: false,
        macOptionIsMeta: config.macOptionIsMeta,
        // Option+drag selects text while an app like mc uses the mouse.
        macOptionClickForcesSelection: true,
        rightClickSelectsWord: config.rightClickSelectsWord,
        fastScrollSensitivity: config.fastScrollSensitivity,
        allowProposedApi: true,
        minimumContrastRatio: config.minimumContrastRatio,
        letterSpacing: config.letterSpacing,
        lineHeight: config.lineHeight,
        theme: {
          background: config.backgroundImage
            ? "transparent"
            : themeColors.background,
          foreground: themeColors.foreground,
          cursor: themeColors.cursor,
          cursorAccent: themeColors.cursorAccent,
          selectionBackground: themeColors.selectionBackground,
          selectionForeground: themeColors.selectionForeground,
          black: themeColors.black,
          red: themeColors.red,
          green: themeColors.green,
          yellow: themeColors.yellow,
          blue: themeColors.blue,
          magenta: themeColors.magenta,
          cyan: themeColors.cyan,
          white: themeColors.white,
          brightBlack: themeColors.brightBlack,
          brightRed: themeColors.brightRed,
          brightGreen: themeColors.brightGreen,
          brightYellow: themeColors.brightYellow,
          brightBlue: themeColors.brightBlue,
          brightMagenta: themeColors.brightMagenta,
          brightCyan: themeColors.brightCyan,
          brightWhite: themeColors.brightWhite,
        },
      };

      const fitAddon = new FitAddon();
      const clipboardProvider = new RobustClipboardProvider();
      const clipboardAddon = new ClipboardAddon(undefined, clipboardProvider);
      const unicode11Addon = new Unicode11Addon();
      const searchAddon = new SearchAddon();
      const webLinksAddon = new WebLinksAddon((event, uri) => {
        const url =
          uri.startsWith("http://") || uri.startsWith("https://")
            ? uri
            : `https://${uri}`;

        const behavior = termSettingsRef.current.linkClickBehavior;
        const modifier = event.ctrlKey || event.metaKey;

        // A plain click is left alone so it can select text.
        if (behavior === "modifier" && !modifier) return;
        if (behavior === "direct" || modifier) {
          window.open(url, "_blank", "noopener,noreferrer");
        } else {
          setLinkClickDialog({ url });
        }
      });

      fitAddonRef.current = fitAddon;
      searchAddonRef.current = searchAddon;
      terminal.loadAddon(fitAddon);
      terminal.loadAddon(clipboardAddon);
      terminal.loadAddon(unicode11Addon);
      terminal.loadAddon(webLinksAddon);
      terminal.loadAddon(searchAddon);

      searchAddon.onDidChangeResults(({ resultIndex, resultCount }) => {
        setSearchResultIndex(resultIndex);
        setSearchResultCount(resultCount);
      });

      terminal.unicode.activeVersion = "11";

      terminal.open(xtermRef.current);
      applyTerminalPadding(terminal, termSettingsRef.current.padding);

      const xtermTextarea = xtermRef.current.querySelector("textarea");
      if (xtermTextarea) {
        xtermTextarea.setAttribute("autocomplete", "off");
        xtermTextarea.setAttribute("autocorrect", "off");
        xtermTextarea.setAttribute("autocapitalize", "none");
        xtermTextarea.setAttribute("spellcheck", "false");
        xtermTextarea.setAttribute("data-gramm", "false");
        xtermTextarea.setAttribute("data-gramm_editor", "false");
        xtermTextarea.setAttribute("data-enable-grammarly", "false");
      }

      terminal.onTitleChange((title) => {
        if (title) onTitleChange?.(title);
      });
      void fontsLoaded.then(() => {
        repaintTerminal(terminal);
        fitTerminal();
      });

      let tmuxWheelPixels = 0;
      let tmuxWheelTimer: ReturnType<typeof setTimeout> | null = null;
      const wheelGesture = createWheelGesture();
      terminal.attachCustomWheelEventHandler((ev) => {
        const cfg = termSettingsRef.current;
        const action = terminalWheelAction(wheelGesture(ev), cfg);
        if (action === "zoom") {
          changeTerminalFontSize(ev.deltaY < 0 ? 1 : -1);
          return false;
        }
        if (action === "fast") {
          const lines = Math.round(
            (Math.abs(ev.deltaY) / 100) * (cfg.fastScrollSensitivity ?? 5),
          );
          terminal.scrollLines(ev.deltaY > 0 ? lines : -lines);
          ev.preventDefault();
          return false;
        }
        // Over tmux without mouse mode, xterm would send arrow keys to the
        // shell. Ask tmux to scroll its own history instead.
        const tmuxName =
          tmuxSessionNameRef.current ?? tmuxSessionPropRef.current;
        if (
          tmuxName &&
          tmuxName !== "(active)" &&
          terminal.buffer.active.type === "alternate" &&
          terminal.modes.mouseTrackingMode === "none"
        ) {
          ev.preventDefault();
          tmuxWheelPixels += wheelPixels(ev.deltaY, ev.deltaMode);
          if (!tmuxWheelTimer) {
            tmuxWheelTimer = setTimeout(() => {
              tmuxWheelTimer = null;
              const pixels = tmuxWheelPixels;
              tmuxWheelPixels = 0;
              if (pixels === 0) return;
              if (webSocketRef.current?.readyState !== WebSocket.OPEN) return;
              webSocketRef.current.send(
                JSON.stringify({
                  type: "tmux_scroll",
                  data: {
                    sessionName: tmuxName,
                    direction: pixels < 0 ? "up" : "down",
                    lines: tmuxScrollLines(pixels),
                  },
                }),
              );
            }, 50);
          }
          return false;
        }
        if (
          wheelHasNothingToScroll(
            terminal.buffer.active,
            terminal.modes.mouseTrackingMode,
          )
        ) {
          ev.preventDefault();
          return false;
        }
        return true;
      });

      fitTerminal();
      // Double-rAF ensures layout is fully settled (fonts, flexbox, etc.) before
      // committing the fitted size, preventing the "terminal too short" glitch.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fitTerminal();
          setIsFitted(true);
        });
      });

      // Send one-finger drags through xterm's real wheel DOM path. This keeps
      // scrollback, alternate-buffer/tmux, mouse reporting and wheel remainder
      // handling identical to desktop wheel input.
      let disposeTouchWheel = () => {};
      let touchWheelDisposed = false;
      loadTouchInputSettings(api).then((settings) => {
        if (!touchWheelDisposed && xtermRef.current) {
          disposeTouchWheel = installTouchWheelCoordinator(
            xtermRef.current,
            undefined,
            settings,
          );
        }
      });
      const element = xtermRef.current;
      const handleContextMenu = createTerminalContextMenuHandler(
        terminal,
        { writeTextToClipboard, readTextFromClipboard },
        {
          onCtrlClick: onOpenFileManager ? openFilesAtCwd : undefined,
          onMenu: setMenuAt,
        },
      );
      element?.addEventListener("contextmenu", handleContextMenu);

      // Select all inside tmux only reaches the screen; ask tmux for the rest.
      const selectionWatch = terminal.onSelectionChange(() => {
        const selection = terminal.getSelection();
        if (fullCopyRef.current?.selection !== selection)
          fullCopyRef.current = null;
        if (
          !selection ||
          captureRequestRef.current?.selection === selection ||
          fullCopyRef.current ||
          !isWholeAltScreenSelected(
            terminal.buffer.active.type,
            terminal.getSelectionPosition(),
            terminal.buffer.active.length,
          ) ||
          webSocketRef.current?.readyState !== WebSocket.OPEN
        )
          return;
        const id = (captureRequestRef.current?.id ?? 0) + 1;
        captureRequestRef.current = { id, selection };
        webSocketRef.current.send(
          JSON.stringify({
            type: "tmux_capture",
            data: {
              requestId: id,
              sessionName:
                tmuxSessionNameRef.current ?? tmuxSessionPropRef.current,
            },
          }),
        );
      });
      const handleCopy = (e: ClipboardEvent) => {
        const selection = terminal.getSelection();
        const text = textForCopy(fullCopyRef.current, selection);
        if (text === selection || !e.clipboardData) return;
        e.clipboardData.setData("text/plain", text);
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      element?.addEventListener("copy", handleCopy, true);

      const handleSelectionMouseUp = (e: MouseEvent) => {
        const text = selectedTextToCopy({
          copyOnSelect: getCopyOnSelect(),
          button: e.button,
          selection: textForCopy(fullCopyRef.current, terminal.getSelection()),
        });
        if (text) void writeTextToClipboard(text);
      };
      element?.addEventListener("mouseup", handleSelectionMouseUp);

      const handleMiddleClick = (e: MouseEvent) => {
        if (
          e.button !== 1 ||
          !getCopyOnSelect() ||
          getRightClickAction() === "native"
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        readTextFromClipboard().then((text) => {
          if (text) terminal.paste(text);
        });
      };
      element?.addEventListener("auxclick", handleMiddleClick);

      const handlePaste = createTerminalNativePasteHandler(
        (text) => terminal.paste(text),
        (file) => void imageUploadRef.current(file, "clipboard"),
      );
      // Capture before xterm handles paste, so images do not become empty or duplicate input.
      element?.addEventListener("paste", handlePaste, true);

      let tmuxDragTracking = false;
      const handleTmuxDragStart = (e: MouseEvent) => {
        if (e.button !== 0) return;
        if (!tmuxSessionNameRef.current) return;
        tmuxDragTracking = true;
      };
      const handleTmuxDragMove = () => {
        if (!tmuxDragTracking) return;
        tmuxDragTracking = false;
        if (tmuxCopyModeHintShownRef.current) return;
        tmuxCopyModeHintShownRef.current = true;
        toast.info(t("terminal.tmuxCopyHint"), { duration: 5000 });
      };
      const handleTmuxDragEnd = () => {
        tmuxDragTracking = false;
      };
      element?.addEventListener("mousedown", handleTmuxDragStart);
      element?.addEventListener("mousemove", handleTmuxDragMove);
      element?.addEventListener("mouseup", handleTmuxDragEnd);

      const handleBackspaceMode = (e: KeyboardEvent) => {
        if (e.key !== "Backspace") return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (termSettingsRef.current.backspaceMode !== "control-h") return;

        e.preventDefault();
        e.stopPropagation();

        sendUserInput("\x08");
        return false;
      };

      // On macOS Electron, Tab key events can be swallowed by Chromium's focus
      // traversal system before xterm.js sees them. Calling preventDefault() in
      // the capture phase blocks that traversal while still allowing the event to
      // reach xterm.js's internal handler (which fires our attachCustomKeyEventHandler).
      const handleTabCapture = (e: KeyboardEvent) => {
        if (isTabKeyEvent(e)) {
          e.preventDefault();
        }
      };

      element?.addEventListener("keydown", handleBackspaceMode, true);
      element?.addEventListener("keydown", handleTabCapture, true);

      const resizeObserver = new ResizeObserver(() => {
        // Background keep-alive tabs still observe layout; skip fit work.
        if (!isVisibleRef.current) return;
        if (resizeTimeout.current) clearTimeout(resizeTimeout.current);
        resizeTimeout.current = setTimeout(() => {
          if (isVisibleRef.current) {
            performFit();
          }
        }, 50);
      });

      const observeTarget = xtermRef.current.parentElement ?? xtermRef.current;
      resizeObserver.observe(observeTarget);

      return () => {
        touchWheelDisposed = true;
        isFittingRef.current = false;
        resizeObserver.disconnect();
        clipboardProvider.dispose();
        element?.removeEventListener("contextmenu", handleContextMenu);
        element?.removeEventListener("mouseup", handleSelectionMouseUp);
        element?.removeEventListener("copy", handleCopy, true);
        selectionWatch.dispose();
        element?.removeEventListener("auxclick", handleMiddleClick);
        element?.removeEventListener("paste", handlePaste, true);
        element?.removeEventListener("mousedown", handleTmuxDragStart);
        element?.removeEventListener("mousemove", handleTmuxDragMove);
        element?.removeEventListener("mouseup", handleTmuxDragEnd);
        element?.removeEventListener("keydown", handleBackspaceMode, true);
        element?.removeEventListener("keydown", handleTabCapture, true);
        disposeTouchWheel();
        if (notifyTimerRef.current) clearTimeout(notifyTimerRef.current);
        if (resizeTimeout.current) clearTimeout(resizeTimeout.current);
      };
    }, [xtermRef, terminal]);

    // WebGL draws an opaque background, which would hide a background image.
    const gpuRendering =
      termUser.gpuRendering !== false && !termSettings.backgroundImage;
    const inlineImages = termUser.inlineImages !== false;
    useEffect(() => {
      // Runs after the effect above has opened the terminal.
      if (!terminal?.element) return;
      const addons = loadRendererAddons(terminal, {
        gpuRendering,
        inlineImages,
      });
      return () => addons.dispose();
    }, [terminal, gpuRendering, inlineImages]);

    const isMountedRef = useRef(false);

    useEffect(
      () => () => {
        terminalInputDisposableRef.current?.dispose();
        terminalInputDisposableRef.current = null;
      },
      [],
    );

    useEffect(() => {
      isMountedRef.current = true;

      return () => {
        if (!isMountedRef.current) {
          return;
        }

        isUnmountingRef.current = true;
        shouldNotReconnectRef.current = true;
        isReconnectingRef.current = false;
        setIsConnecting(false);
        if (reconnectTimeoutRef.current)
          clearTimeout(reconnectTimeoutRef.current);
        if (connectionTimeoutRef.current)
          clearTimeout(connectionTimeoutRef.current);
        if (totpTimeoutRef.current) clearTimeout(totpTimeoutRef.current);
        if (pingIntervalRef.current) {
          clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        if (pongTimeoutRef.current) {
          clearTimeout(pongTimeoutRef.current);
          pongTimeoutRef.current = null;
        }

        if (webSocketRef.current) {
          webSocketRef.current.close();
        }

        isMountedRef.current = false;
      };
    }, [hostConfig.id, hostConfig.instanceId]);

    useEffect(() => {
      let cancelled = false;
      const loadKeybindings = () => {
        getCustomKeybindings()
          .then((bindings) => {
            if (!cancelled) {
              customKeybindingsRef.current = bindings.filter(
                (kb) => kb.enabled,
              );
            }
          })
          .catch(() => {
            // keep previous/empty bindings on failure, non-fatal
          });
      };
      loadKeybindings();
      window.addEventListener("customKeybindingsChanged", loadKeybindings);
      return () => {
        cancelled = true;
        window.removeEventListener("customKeybindingsChanged", loadKeybindings);
      };
    }, []);

    useEffect(() => {
      if (!terminal) return;

      const handleCustomKey = (e: KeyboardEvent): boolean => {
        if (e.type !== "keydown") {
          return true;
        }

        // Custom user keybindings take priority over built-in defaults, but
        // never override autocomplete popup navigation while it is open.
        if (!showAutocompleteRef.current) {
          const matched = findMatchingKeybinding(
            e,
            customKeybindingsRef.current,
          );
          // In a plugin view a key bound to another plugin's or the shell's
          // action is left alone, so it reaches the shell, which runs it. A
          // view can only run its own plugin's actions.
          if (
            matched &&
            !globalShortcutHandler.current &&
            !isOwnKeybindingAction(matched.action.type)
          ) {
            return false;
          }
          // The terminal's own actions run here; the plugin's others go
          // through core, and the key passes through while nothing does.
          const handled =
            !!matched &&
            (isTerminalKeybindingAction(matched.action.type)
              ? dispatchKeybindingAction(matched.action, {
                  terminal,
                  webSocketRef,
                  send: sendUserInput,
                  writeTextToClipboard,
                  readTextFromClipboard,
                })
              : runKeybindingAction(matched.action, {
                  host: {
                    ip: hostConfig.ip,
                    username: hostConfig.username,
                    port: hostConfig.port,
                    name: hostConfig.name,
                  },
                  send: sendUserInput,
                }));
          if (handled) {
            e.preventDefault();
            e.stopPropagation();
            return false;
          }
        }

        if (
          showSearchRef.current &&
          e.key === "Escape" &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey &&
          !e.shiftKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          closeSearch();
          return false;
        }

        if (
          (e.ctrlKey || e.metaKey) &&
          !e.altKey &&
          !e.shiftKey &&
          e.key.toLowerCase() === "f"
        ) {
          e.preventDefault();
          e.stopPropagation();
          openSearch();
          return false;
        }

        if (navigator.userAgent.includes("Android")) {
          const sequence = getAndroidHardwareKeySequence(
            e,
            terminal.modes.applicationCursorKeysMode,
            termSettingsRef.current.backspaceMode,
          );
          if (sequence) {
            e.preventDefault();
            e.stopPropagation();
            sendUserInput(sequence);
            return false;
          }
        }

        if (
          hasDock &&
          e.ctrlKey &&
          e.shiftKey &&
          !e.altKey &&
          !e.metaKey &&
          e.key.toLowerCase() === "a"
        ) {
          e.preventDefault();
          e.stopPropagation();
          toggleDock();
          return false;
        }
        const macLineNav = getMacLineNavigationSequence(e);
        if (macLineNav) {
          e.preventDefault();
          e.stopPropagation();
          sendUserInput(macLineNav);
          return false;
        }
        if (isMacClearKey(e)) {
          e.preventDefault();
          e.stopPropagation();
          terminal.clear();
          return false;
        }

        // Forward global app shortcuts to AppShell directly, xterm swallows
        // all keydown events and synthetic re-dispatch is unreliable.
        // stopPropagation prevents the same event from also firing the window listener.
        if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
          const globalCodes = [
            "BracketRight",
            "BracketLeft",
            "Backslash",
            "Minus",
            "Enter",
          ];
          if (globalCodes.includes(e.code)) {
            // In a plugin view there is no handler here: let the key go up
            // to the shell instead of dropping it.
            if (globalShortcutHandler.current) {
              e.stopPropagation();
              globalShortcutHandler.current(e);
            }
            return false;
          }
        }

        // Only keep the key when core moved to another pane. Otherwise it
        // goes to the shell, where Alt+Arrow jumps a word.
        if (isPaneNavHotkey(e)) {
          globalShortcutHandler.current?.(e);
          if (e.defaultPrevented) {
            e.stopPropagation();
            return false;
          }
        }

        if (isTabJumpHotkey(e)) {
          if (globalShortcutHandler.current) {
            e.stopPropagation();
            globalShortcutHandler.current(e);
          }
          return false;
        }

        const fontZoomDirection = getTerminalFontZoomDirection(e);
        if (fontZoomDirection !== 0) {
          e.preventDefault();
          e.stopPropagation();
          changeTerminalFontSize(fontZoomDirection);
          return false;
        }

        if (
          !handleTerminalClipboardKeyEvent(
            e,
            terminal,
            { writeTextToClipboard, readTextFromClipboard },
            { plainPasteMode: "native" },
          )
        ) {
          return false;
        }

        if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey) {
          const key = e.key.toLowerCase();
          const blockedKeys = ["w", "t", "n", "q"];
          if (blockedKeys.includes(key)) {
            e.preventDefault();
            e.stopPropagation();
            const ctrlCode = key.charCodeAt(0) - 96;
            sendUserInput(String.fromCharCode(ctrlCode));
            return false;
          }
        }

        if (showAutocompleteRef.current) {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setShowAutocomplete(false);
            setAutocompleteSuggestions([]);
            currentAutocompleteCommand.current = "";
            return false;
          }

          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();

            const currentIndex = autocompleteSelectedIndexRef.current;
            const suggestionsLength = autocompleteSuggestionsRef.current.length;

            if (e.key === "ArrowDown") {
              const newIndex =
                currentIndex < suggestionsLength - 1 ? currentIndex + 1 : 0;
              setAutocompleteSelectedIndex(newIndex);
            } else if (e.key === "ArrowUp") {
              const newIndex =
                currentIndex > 0 ? currentIndex - 1 : suggestionsLength - 1;
              setAutocompleteSelectedIndex(newIndex);
            }
            return false;
          }

          if (
            e.key === "Enter" &&
            autocompleteSuggestionsRef.current.length > 0
          ) {
            e.preventDefault();
            e.stopPropagation();

            const selectedCommand =
              autocompleteSuggestionsRef.current[
                autocompleteSelectedIndexRef.current
              ];
            const currentCmd = currentAutocompleteCommand.current;
            const completion = selectedCommand.substring(currentCmd.length);

            for (const char of completion) sendUserInput(char);

            updateCurrentCommandRef.current(selectedCommand);

            setShowAutocomplete(false);
            setAutocompleteSuggestions([]);
            currentAutocompleteCommand.current = "";

            return false;
          }

          if (
            isTabKeyEvent(e) &&
            !e.ctrlKey &&
            !e.altKey &&
            !e.metaKey &&
            !e.shiftKey
          ) {
            e.preventDefault();
            e.stopPropagation();
            const currentIndex = autocompleteSelectedIndexRef.current;
            const suggestionsLength = autocompleteSuggestionsRef.current.length;
            const newIndex =
              currentIndex < suggestionsLength - 1 ? currentIndex + 1 : 0;
            setAutocompleteSelectedIndex(newIndex);
            return false;
          }

          setShowAutocomplete(false);
          setAutocompleteSuggestions([]);
          currentAutocompleteCommand.current = "";
          return true;
        }

        const shouldAcceptAutosuggestion =
          autosuggestionRef.current &&
          ((e.key === "ArrowRight" &&
            !e.ctrlKey &&
            !e.altKey &&
            !e.metaKey &&
            !e.shiftKey) ||
            (e.key === "End" &&
              !e.ctrlKey &&
              !e.altKey &&
              !e.metaKey &&
              !e.shiftKey) ||
            (e.ctrlKey &&
              !e.altKey &&
              !e.metaKey &&
              !e.shiftKey &&
              e.key.toLowerCase() === "f"));

        if (shouldAcceptAutosuggestion) {
          e.preventDefault();
          e.stopPropagation();
          acceptAutosuggestion();
          return false;
        }

        if (
          isTabKeyEvent(e) &&
          e.shiftKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey
        ) {
          e.preventDefault();
          e.stopPropagation();
          sendUserInput("\x1b[Z");
          return false;
        }

        if (
          isTabKeyEvent(e) &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.metaKey &&
          !e.shiftKey
        ) {
          e.preventDefault();
          e.stopPropagation();

          const sendTabToShell = () => sendUserInput("\t");

          if (!isAutocompleteEnabled()) {
            clearAutosuggestion();
            sendTabToShell();
            return false;
          }

          const currentLine = getCurrentCommandRef.current();
          if (!historyCompletesTab(currentLine)) {
            clearAutosuggestion();
            sendTabToShell();
            return false;
          }
          const currentCmd = currentLine.trim();

          if (webSocketRef.current?.readyState === 1) {
            const matches = autocompleteHistory.current
              .filter(
                (cmd) =>
                  cmd.startsWith(currentCmd) &&
                  cmd !== currentCmd &&
                  cmd.length > currentCmd.length,
              )
              .slice(0, 5);

            if (matches.length === 1) {
              const completedCommand = matches[0];
              const completion = completedCommand.substring(currentCmd.length);

              for (const char of completion) sendUserInput(char);

              updateCurrentCommandRef.current(completedCommand);
              clearAutosuggestion();
            } else if (matches.length > 1) {
              currentAutocompleteCommand.current = currentCmd;
              setAutocompleteSuggestions(matches);
              setAutocompleteSelectedIndex(0);
              clearAutosuggestion();

              const cursorY = terminal.buffer.active.cursorY;
              const cursorX = terminal.buffer.active.cursorX;
              const rect = xtermRef.current?.getBoundingClientRect();

              if (rect) {
                const cellHeight =
                  terminal.rows > 0 ? rect.height / terminal.rows : 20;
                const cellWidth =
                  terminal.cols > 0 ? rect.width / terminal.cols : 10;

                const itemHeight = 32;
                const footerHeight = 32;
                const maxMenuHeight = 240;
                const estimatedMenuHeight = Math.min(
                  matches.length * itemHeight + footerHeight,
                  maxMenuHeight,
                );
                const cursorBottomY = rect.top + (cursorY + 1) * cellHeight;
                const cursorTopY = rect.top + cursorY * cellHeight;
                const spaceBelow = window.innerHeight - cursorBottomY;
                const spaceAbove = cursorTopY;

                const showAbove =
                  spaceBelow < estimatedMenuHeight && spaceAbove > spaceBelow;

                setAutocompletePosition({
                  top: showAbove
                    ? Math.max(0, cursorTopY - estimatedMenuHeight)
                    : cursorBottomY,
                  left: Math.max(0, rect.left + cursorX * cellWidth),
                });
              }

              setShowAutocomplete(true);
            } else {
              clearAutosuggestion();
              sendTabToShell();
            }
          }
          return false;
        }

        return true;
      };

      terminal.attachCustomKeyEventHandler(handleCustomKey);
    }, [hasDock, toggleDock, terminal]);

    useEffect(() => {
      if (!terminal || !hostConfig || !isVisible) return;
      if (isConnected || isConnecting) return;

      if (isReconnectingRef.current || reconnectTimeoutRef.current !== null) {
        return;
      }

      if (shouldNotReconnectRef.current) {
        return;
      }

      if (
        webSocketRef.current &&
        (webSocketRef.current.readyState === WebSocket.OPEN ||
          webSocketRef.current.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      setIsConnecting(true);
      fitTerminal();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fitTerminal();
          if (terminal.cols > 0 && terminal.rows > 0) {
            scheduleNotify(terminal.cols, terminal.rows);
            connectToHost(terminal.cols, terminal.rows);
          }
        });
      });
    }, [terminal, hostConfig.id, isVisible, isConnected, isConnecting]);

    useEffect(() => {
      if (!terminal || !fitAddonRef.current) return;

      if (!isVisible) {
        lastFittedSizeRef.current = null;
        lastSentSizeRef.current = null;
        return;
      }

      const fitTimeoutId = setTimeout(() => {
        if (!isFittingRef.current && terminal.cols > 0 && terminal.rows > 0) {
          performFit();
          if (!splitScreen && !isConnecting && !disableAutoFocus) {
            requestAnimationFrame(() => terminal.focus());
          }
        }
      }, 50);

      return () => clearTimeout(fitTimeoutId);
    }, [terminal, isVisible, splitScreen, isConnecting]);

    const hasConnectionError = !!connectionError;

    function getImageUploadErrorMessage(
      error: unknown,
      fallback = t("terminal.imageUploadFailed"),
    ): string {
      if (error instanceof Error && error.message) return error.message;
      const response = (
        error as {
          response?: {
            data?: { error?: string; message?: string };
          };
        }
      )?.response;
      return response?.data?.error || response?.data?.message || fallback;
    }

    async function handleImageUpload(
      file: File,
      source: TerminalImageUploadSource,
    ) {
      if (file.type && !file.type.startsWith("image/")) {
        toast.error(t("terminal.imageChooseFile"));
        return;
      }
      setIsImageUploading(true);
      try {
        const form = buildImageUploadFormData(
          file,
          hostConfig.instanceId ?? "",
          source,
        );
        const uploadApi = selectImageUploadApi(
          sessionOriginRef.current,
          api,
          remoteApi,
        );
        const response = await uploadApi.post("/image-upload", form, {
          headers: { "Content-Type": undefined },
        });
        const { shellPath } = response.data as {
          shellPath: string;
        };
        const pathInserted =
          webSocketRef.current?.readyState === WebSocket.OPEN;
        if (pathInserted) {
          webSocketRef.current?.send(
            JSON.stringify({
              type: "input",
              data: uploadedPathInput.path(shellPath),
            }),
          );
          toast.success(t("terminal.imageUploaded", { path: shellPath }));
        } else {
          toast.warning(
            t("terminal.imageUploadedNotPasted", { path: shellPath }),
          );
        }
      } catch (error) {
        const response = (error as { response?: { data?: { code?: string } } })
          ?.response;
        const code = response?.data?.code;
        const message = getImageUploadErrorMessage(error);
        toast.error(code ? `${message} (${code})` : message);
      } finally {
        setIsImageUploading(false);
      }
    }

    /**
     * Upload a dropped file that is not an image to the host as it is, and
     * type its path followed by a space.
     */
    async function handleFileUpload(file: File) {
      if (file.size > TERMINAL_UPLOAD_MAX_BYTES) {
        toast.error(t("terminal.fileTooLarge", { name: file.name }));
        return;
      }
      setIsImageUploading(true);
      try {
        const form = buildFileUploadFormData(file, hostConfig.instanceId ?? "");
        const uploadApi = selectImageUploadApi(
          sessionOriginRef.current,
          api,
          remoteApi,
        );
        const response = await uploadApi.post("/file-upload", form, {
          headers: { "Content-Type": undefined },
        });
        const { shellPath } = response.data as { shellPath: string };
        const pathInserted =
          webSocketRef.current?.readyState === WebSocket.OPEN;
        if (pathInserted) {
          webSocketRef.current?.send(
            JSON.stringify({
              type: "input",
              data: uploadedPathInput.path(shellPath),
            }),
          );
          toast.success(t("terminal.fileUploaded", { path: shellPath }));
        } else {
          toast.warning(
            t("terminal.fileUploadedNotPasted", { path: shellPath }),
          );
        }
      } catch (error) {
        const response = (error as { response?: { data?: { code?: string } } })
          ?.response;
        const code = response?.data?.code;
        // With image storage set to local, only images can be uploaded.
        if (code === "FILE_LOCAL_STORAGE_UNSUPPORTED") {
          toast.error(t("terminal.imageChooseFile"));
          return;
        }
        const message = getImageUploadErrorMessage(
          error,
          t("terminal.fileUploadFailed"),
        );
        toast.error(code ? `${message} (${code})` : message);
      } finally {
        setIsImageUploading(false);
      }
    }

    // One at a time, so the paths are typed in drop order.
    async function handleDroppedFiles(files: File[]) {
      for (const file of files) {
        if (isConvertibleImage(file)) await handleImageUpload(file, "file");
        else await handleFileUpload(file);
      }
    }

    // Keep the terminal session and upload callback current without rebuilding xterm.
    useEffect(() => {
      imageUploadRef.current = handleImageUpload;
      droppedFilesRef.current = handleDroppedFiles;
    });

    async function handleClipboardImage() {
      if (!navigator.clipboard?.read) {
        toast.error(t("terminal.imageClipboardUnavailable"));
        return;
      }
      setIsImageUploading(true);
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imageType = item.types.find((type) =>
            type.startsWith("image/"),
          );
          if (!imageType) continue;
          const blob = await item.getType(imageType);
          let clipboardFile = new File([blob], "clipboard-image.png", {
            type: imageType,
          });
          // Preserve native PNG clipboard bytes. Some browser/platform
          // clipboard implementations decode transparent PNGs incorrectly
          // through canvas, producing an all-black/transparent re-encode.
          // Only rasterize formats that need conversion; the backend checks
          // the resulting image.
          if (
            imageType !== "image/png" &&
            typeof createImageBitmap === "function"
          ) {
            try {
              const bitmap = await createImageBitmap(blob);
              try {
                const canvas = document.createElement("canvas");
                canvas.width = bitmap.width;
                canvas.height = bitmap.height;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("Canvas unavailable");
                context.drawImage(bitmap, 0, 0);
                const png = await new Promise<Blob>((resolve, reject) => {
                  canvas.toBlob((result) => {
                    if (result) resolve(result);
                    else reject(new Error("Clipboard image conversion failed"));
                  }, "image/png");
                });
                clipboardFile = new File([png], "clipboard-image.png", {
                  type: "image/png",
                });
              } finally {
                bitmap.close();
              }
            } catch {
              // Fall back to the original clipboard blob.
            }
          }
          await handleImageUpload(clipboardFile, "clipboard");
          return;
        }
        toast.error(t("terminal.imageClipboardEmpty"));
      } catch (error) {
        toast.error(
          getErrorMessage(error, t("terminal.clipboardImageReadFailed")),
        );
      } finally {
        setIsImageUploading(false);
      }
    }

    const extraTools: ToolEntry[] = [];
    if (isConnected && host) {
      extraTools.push(
        {
          key: "uploadImage",
          group: "session",
          label: t("terminalToolbar.upload"),
          run: () => imageInput.current?.click(),
        },
        {
          key: "pasteImage",
          group: "session",
          label: t("terminalToolbar.paste"),
          run: () => void handleClipboardImage(),
        },
      );
      if (isTmuxAttached)
        extraTools.push({
          key: "detachTmux",
          group: "session",
          label: t("terminalToolbar.detachTmuxDescription"),
          run: () =>
            webSocketRef.current?.send(JSON.stringify({ type: "tmux_detach" })),
        });
      for (const button of toolButtons) {
        extraTools.push({
          key: button.actionId,
          group: "session",
          label: t(button.titleKey),
          run: () => void invokeAction(button.actionId, slotApi),
        });
      }
    }
    extraToolsRef.current = extraTools;
    const toolEntries = buildToolEntries(t, {
      sessionId: sessionTabId,
      hostName: hostConfig.name || hostConfig.ip,
      handle: () => terminalHandle,
    });
    const menuActions: TerminalMenuActions = {
      hasSelection: terminal?.hasSelection() ?? false,
      onCopy: () => {
        if (!terminal) return;
        void writeTextToClipboard(
          textForCopy(fullCopyRef.current, terminal.getSelection()),
        );
      },
      onPaste: () => {
        void readTextFromClipboard().then((text) => {
          if (text) terminal?.paste(text);
        });
      },
      onSelectAll: () => terminal?.selectAll(),
      onFind: () => openToolView("find"),
      onClear: () => terminalHandle.clearScrollback(),
      tools: toolEntries,
    };
    const closeMenu = () => {
      setMenuAt(null);
      setTimeout(() => terminal?.focus(), 0);
    };
    function submitAskedUsername() {
      const name = usernameDraft.trim();
      if (!validUsername(name) || !terminal) return;
      askedUsernameRef.current = name;
      rememberUsername(hostConfig.id, name);
      setAskingUsername(false);
      updateConnectionError(null);
      connectToHost(terminal.cols, terminal.rows);
    }
    function sendCustomKey() {
      const code = customKey.toLowerCase().charCodeAt(0) - 96;
      if (!(code >= 1 && code <= 26)) return;
      if (inBroadcast) {
        void sendToBroadcastGroup(String.fromCharCode(code), { raw: true });
      } else {
        sendUserInput(String.fromCharCode(code));
      }
      setCustomKeyOpen(false);
      setTimeout(() => terminal?.focus(), 0);
    }

    // Closes the tab when the shell ends, unless the host keeps it open to
    // show the last output.
    function endSession() {
      // A shell that ends right away is a refusal (a gateway, a forced
      // command): keep its message on screen.
      const quickExit = Date.now() - connectedAtRef.current < QUICK_EXIT_MS;
      if (!termSettingsRef.current.keepOpenOnExit && !quickExit) {
        onClose?.();
        return;
      }
      sessionEndedRef.current = true;
      terminal?.write(
        `\r\n\x1b[2m${t("terminal.sessionEndedKeepOpen")}\x1b[0m\r\n`,
      );
    }

    reconnectAfterEndRef.current = () => {
      if (!terminal) return;
      sessionEndedRef.current = false;
      sessionIdRef.current = null;
      isUnmountingRef.current = false;
      shouldNotReconnectRef.current = false;
      isReconnectingRef.current = false;
      isConnectingRef.current = false;
      reconnectAttempts.current = 0;
      wasDisconnectedBySSH.current = false;
      wasConnectedRef.current = false;
      keepScrollbackRef.current = true;
      updateConnectionError(null);
      connectToHost(terminal.cols, terminal.rows);
    };

    return (
      <div className="relative flex h-full w-full flex-col">
        {inBroadcast && sessionTabId && (
          <>
            <BroadcastBar
              tabId={sessionTabId}
              onCustomKey={() => openToolView("sendKey")}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[125] border"
              style={{ borderColor: "var(--warning)" }}
            />
          </>
        )}
        <input
          ref={imageInput}
          hidden
          type="file"
          accept="image/*"
          disabled={isImageUploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void handleImageUpload(file, "file");
          }}
        />
        <div
          className="relative min-h-0 w-full flex-1"
          data-check-bg="skip"
          {...imageDropHandlers}
          style={{
            backgroundColor: backgroundImage ? "transparent" : backgroundColor,
            ...(backgroundSrc && {
              backgroundImage: `url("${backgroundSrc}")`,
              backgroundSize: "cover",
              backgroundPosition: "center",
              backgroundRepeat: "no-repeat",
            }),
          }}
        >
          {backgroundImage && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                backgroundColor: themeColors.background,
                opacity: 1 - backgroundImageOpacity,
              }}
            />
          )}
          <div
            ref={xtermRef}
            className="h-full w-full relative"
            style={{
              pointerEvents: isVisible ? "auto" : "none",
              visibility:
                isConnected && isFitted && !connectionError
                  ? "visible"
                  : "hidden",
            }}
            onClick={() => {
              if (terminal && !splitScreen) {
                terminal.focus();
              }
            }}
          />

          {isImageDragOver && (
            <div className="pointer-events-none absolute inset-0 z-[125] flex items-center justify-center border-2 border-dashed border-accent-brand bg-background/70">
              <div className="flex items-center gap-2 text-sm text-foreground">
                <FileUp className="size-4 text-accent-brand" />
                {t("terminal.fileDropHint")}
              </div>
            </div>
          )}

          <ZmodemBar
            state={zmodemState}
            onFiles={(files) => zmodemRef.current?.sendFiles(files)}
            onCancel={() => zmodemRef.current?.abort()}
          />

          {isConnected &&
            host &&
            dockContributions.map((contribution, index) => {
              const Icon = contribution.icon;
              return (
                <Button
                  key={contribution.actionId}
                  type="button"
                  size="icon"
                  variant="secondary"
                  onClick={() =>
                    setDock((open) =>
                      open?.id === contribution.actionId
                        ? null
                        : { id: contribution.actionId, props: {} },
                    )
                  }
                  title={
                    t(contribution.titleKey) +
                    (index === 0 ? " (Ctrl+Shift+A)" : "")
                  }
                  className="absolute top-2 z-[110] size-8 bg-black/60 text-white/75 hover:bg-black/80 hover:text-white"
                  style={{ right: 8 + index * 40 }}
                >
                  {Icon && <Icon className="size-4" />}
                </Button>
              );
            })}

          {dock &&
            (() => {
              const contribution = dockContributions.find(
                (item) => item.actionId === dock.id,
              );
              const Panel = contribution?.component;
              if (!Panel) return null;
              // The panel's box: it fills it, here or drawn over a frame.
              return (
                <div className="absolute top-12 right-2 z-[120] flex h-[calc(100%-4rem)] w-[min(420px,calc(100%-1rem))] flex-col border border-border bg-background shadow-xl">
                  <Panel
                    host={host}
                    hostId={hostConfig.id}
                    hostLabel={`${hostConfig.username}@${hostConfig.name || hostConfig.ip}`}
                    panelProps={dock.props}
                    placed
                    onClose={closeDock}
                    onRunInTerminal={handleRunCommandInTerminal}
                  />
                </div>
              );
            })()}

          {isQuickConnect &&
            isConnected &&
            !isQuickConnectSaved &&
            onSaveQuickConnect && (
              <Button
                size="sm"
                variant="secondary"
                disabled={isSavingQuickConnect}
                onClick={async () => {
                  setIsSavingQuickConnect(true);
                  try {
                    await onSaveQuickConnect();
                    setIsQuickConnectSaved(true);
                  } catch {
                    // The shell reports the failure with a toast.
                  } finally {
                    setIsSavingQuickConnect(false);
                  }
                }}
                className="absolute top-2 left-2 z-[110] h-7 gap-1.5 bg-black/60 text-white/80 hover:bg-black/80 hover:text-white"
              >
                <Save className="size-3.5" />
                {t("hosts.addHost")}
              </Button>
            )}

          <ConnectionScreen
            status={
              showDisconnectedOverlay
                ? "disconnected"
                : isConnecting
                  ? "connecting"
                  : hasConnectionError
                    ? "error"
                    : "connected"
            }
            message={t("terminal.connecting")}
            detail={
              hostConfig.ip
                ? `${hostConfig.username ? `${hostConfig.username}@` : ""}${hostConfig.ip}${hostConfig.port ? `:${hostConfig.port}` : ""}`
                : undefined
            }
            errorDetail={connectionError}
            backgroundColor={backgroundColor}
            attempt={reconnectAttempts.current}
            maxAttempts={maxReconnectAttempts}
            disconnectedMessage={t("terminal.connectionLost")}
            onManualRetry={() => {
              setShowDisconnectedOverlay(false);
              isUnmountingRef.current = false;
              shouldNotReconnectRef.current = false;
              isReconnectingRef.current = false;
              isConnectingRef.current = false;
              reconnectAttempts.current = 0;
              wasDisconnectedBySSH.current = false;
              wasConnectedRef.current = false;
              updateConnectionError(null);
              if (terminal) {
                terminal.clear();
                connectToHost(terminal.cols, terminal.rows);
              }
            }}
            onClose={onClose}
            extraActions={
              accessRequestTab ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    tabsApi.openSingletonTab(accessRequestTab, {
                      data: { hostId: hostConfig.id },
                    })
                  }
                >
                  {t(
                    accessRequestVerify
                      ? "terminal.verifyAccess"
                      : "terminal.requestAccess",
                  )}
                </Button>
              ) : onEditHost ? (
                <Button size="sm" variant="outline" onClick={onEditHost}>
                  {t("terminal.editHost")}
                </Button>
              ) : undefined
            }
            logPosition={hasConnectionError ? "top" : "bottom"}
          />

          <TOTPDialog
            isOpen={totpRequired}
            prompt={totpPrompt}
            mode={mfaPromptMode}
            waiting={mfaWaiting}
            onSubmit={handleTotpSubmit}
            onCancel={handleTotpCancel}
            backgroundColor={backgroundColor}
          />

          <SSHAuthDialog
            isOpen={showAuthDialog}
            reason={authDialogReason}
            onSubmit={handleAuthDialogSubmit}
            onCancel={handleAuthDialogCancel}
            hostInfo={{
              ip: hostConfig.ip,
              port: hostConfig.port,
              username: hostConfig.username,
              name: hostConfig.name,
            }}
            backgroundColor={backgroundColor}
          />

          <PassphraseDialog
            isOpen={showPassphraseDialog}
            onSubmit={handlePassphraseSubmit}
            onCancel={handlePassphraseCancel}
            hostInfo={{
              ip: hostConfig.ip,
              port: hostConfig.port,
              username: hostConfig.username,
              name: hostConfig.name,
            }}
            backgroundColor={backgroundColor}
          />

          <BrowserSignInDialog
            isOpen={browserSignIn !== null}
            label={browserSignIn?.label ?? ""}
            url={browserSignIn?.url ?? ""}
            code={browserSignIn?.code ?? ""}
            onContinue={handleBrowserSignInContinue}
            onCancel={handleBrowserSignInCancel}
            onOpenUrl={handleBrowserSignInOpenUrl}
            backgroundColor={backgroundColor}
          />

          <ComponentSlot
            slotId={TERMINAL_OVERLAY_SLOT}
            when={{ host, shared: sessionShared }}
            props={overlayProps as unknown as Record<string, unknown>}
          />

          {hostKeyVerification?.isOpen && (
            <HostKeyVerificationDialog
              isOpen={true}
              scenario={hostKeyVerification.scenario}
              {...hostKeyVerification.data}
              onAccept={() => {
                if (webSocketRef.current) {
                  webSocketRef.current.send(
                    JSON.stringify({
                      type: "host_key_verification_response",
                      data: { action: "accept" },
                    }),
                  );
                }
                setHostKeyVerification(null);
              }}
              onReject={() => {
                if (webSocketRef.current) {
                  webSocketRef.current.send(
                    JSON.stringify({
                      type: "host_key_verification_response",
                      data: { action: "reject" },
                    }),
                  );
                }
                setHostKeyVerification(null);
                setIsConnecting(false);
                updateConnectionError(t("terminal.hostKeyRejected"));
              }}
              backgroundColor={backgroundColor}
            />
          )}

          {tmuxSessionPicker && (
            <TmuxSessionPicker
              isOpen={true}
              sessions={tmuxSessionPicker.sessions}
              onSelect={(sessionName) => {
                const picked = tmuxSessionPicker.sessions.find(
                  (s) => s.name === sessionName,
                );
                tmuxReattachRef.current = picked
                  ? { name: picked.name, created: picked.created }
                  : null;
                setTmuxSessionPicker(null);
                if (webSocketRef.current?.readyState === WebSocket.OPEN) {
                  webSocketRef.current.send(
                    JSON.stringify({
                      type: "tmux_attach",
                      data: { sessionName, created: picked?.created },
                    }),
                  );
                }
                setTimeout(() => terminal?.focus(), 50);
              }}
              onCreateNew={() => {
                setTmuxSessionPicker(null);
                if (webSocketRef.current?.readyState === WebSocket.OPEN) {
                  webSocketRef.current.send(
                    JSON.stringify({
                      type: "tmux_attach",
                      data: { sessionName: "" },
                    }),
                  );
                }
                setTimeout(() => terminal?.focus(), 50);
              }}
              onCancel={() => {
                tmuxReattachRef.current = null;
                setTmuxSessionPicker(null);
              }}
              backgroundColor={backgroundColor}
            />
          )}

          <CommandAutocomplete
            visible={showAutocomplete}
            suggestions={autocompleteSuggestions}
            selectedIndex={autocompleteSelectedIndex}
            position={autocompletePosition}
            onSelect={handleAutocompleteSelect}
          />
          <CommandAutosuggestion
            visible={!showAutocomplete && Boolean(autosuggestion)}
            suggestion={autosuggestion}
            position={autosuggestionPosition}
            style={autosuggestionStyle}
          />

          <TerminalSearchBar
            visible={showSearch}
            query={searchQuery}
            onQueryChange={handleSearchQueryChange}
            onFindNext={() => runSearch("next")}
            onFindPrevious={() => runSearch("previous")}
            onClose={closeSearch}
            caseSensitive={searchCaseSensitive}
            onToggleCaseSensitive={toggleSearchCaseSensitive}
            wholeWord={searchWholeWord}
            onToggleWholeWord={toggleSearchWholeWord}
            regex={searchRegex}
            onToggleRegex={toggleSearchRegex}
            resultIndex={searchResultIndex}
            resultCount={searchResultCount}
            inputRef={searchInputRef}
            allTerminals={searchAllTerminals}
            onToggleAllTerminals={
              sessionTabId
                ? () => setSearchAllTerminals((value) => !value)
                : undefined
            }
          >
            {searchAllTerminals && sessionTabId && (
              <FindAllResults query={searchQuery} options={findOptions} />
            )}
          </TerminalSearchBar>

          {showWatch && sessionTabId && (
            <WatchEditor
              tabId={sessionTabId}
              onClose={() => {
                setShowWatch(false);
                setTimeout(() => terminal?.focus(), 0);
              }}
            />
          )}

          <TerminalContextMenu
            at={menuAt}
            onClose={closeMenu}
            actions={menuActions}
          />

          <PanePrompt
            open={askingUsername}
            // Above the connection screen, like the other sign in prompts.
            layer="connection"
            backgroundColor={backgroundColor}
            title={t("terminal.askUsername.title")}
            description={t("terminal.askUsername.description", {
              host: hostConfig.name || hostConfig.ip,
            })}
            onCancel={() => setAskingUsername(false)}
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAskingUsername(false);
                    updateConnectionError(t("terminal.askUsername.cancelled"));
                  }}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!validUsername(usernameDraft)}
                  onClick={submitAskedUsername}
                >
                  {t("terminal.askUsername.connect")}
                </Button>
              </>
            }
          >
            <div className="flex flex-col gap-2">
              <Input
                autoFocus
                value={usernameDraft}
                className="h-8 font-mono"
                aria-label={t("terminal.askUsername.title")}
                onChange={(e) => setUsernameDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") submitAskedUsername();
                }}
              />
              {recentUsernames(hostConfig.id).length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {recentUsernames(hostConfig.id).map((name) => (
                    <Button
                      key={name}
                      variant="outline"
                      size="xs"
                      className="font-mono"
                      onClick={() => setUsernameDraft(name)}
                    >
                      {name}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </PanePrompt>

          <PanePrompt
            open={customKeyOpen}
            title={t("terminalTools.keys.customTitle")}
            description={t("terminalTools.keys.customDescription")}
            onCancel={() => setCustomKeyOpen(false)}
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setCustomKeyOpen(false)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!/^[a-zA-Z]$/.test(customKey)}
                  onClick={sendCustomKey}
                >
                  {t("terminalTools.broadcast.send")}
                </Button>
              </>
            }
          >
            <Input
              autoFocus
              value={customKey}
              maxLength={1}
              className="h-8 w-16 text-center font-mono"
              aria-label={t("terminalTools.keys.customTitle")}
              onChange={(e) => setCustomKey(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") sendCustomKey();
              }}
            />
          </PanePrompt>

          <PanePrompt
            open={!!linkClickDialog}
            title={t("terminal.linkDialogTitle")}
            description={
              <span className="select-all break-all font-mono text-foreground">
                {linkClickDialog?.url}
              </span>
            }
            onCancel={() => setLinkClickDialog(null)}
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setLinkClickDialog(null)}
                >
                  {t("common.cancel")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (linkClickDialog)
                      writeTextToClipboard(linkClickDialog.url);
                    setLinkClickDialog(null);
                  }}
                >
                  {t("terminal.linkDialogCopy")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="border-accent-brand/40 text-accent-brand hover:bg-accent-brand/10 hover:text-accent-brand"
                  onClick={() => {
                    if (linkClickDialog)
                      window.open(
                        linkClickDialog.url,
                        "_blank",
                        "noopener,noreferrer",
                      );
                    setLinkClickDialog(null);
                  }}
                >
                  {t("terminal.linkDialogOpen")}
                </Button>
              </>
            }
          />
        </div>
        {host && isConnected && (
          <ToolStatus tabId={sessionTabId}>
            {isRecording && (
              <span role="status">{t("terminal.recording")}</span>
            )}
            <DataSlot
              slotId="terminal.toolbarStatus"
              rowKey={sessionTabId ?? String(host.id)}
              when={{ host }}
              context={{
                hostId: Number(host.id),
                host,
                isConnected,
                active: isVisible,
              }}
              layout="inline"
            />
          </ToolStatus>
        )}
      </div>
    );
  },
);

export const Terminal = forwardRef<TerminalHandle, SSHTerminalProps>(
  function Terminal(props, ref) {
    return (
      <ConnectionLogProvider>
        <TerminalInner {...props} ref={ref} />
      </ConnectionLogProvider>
    );
  },
);
