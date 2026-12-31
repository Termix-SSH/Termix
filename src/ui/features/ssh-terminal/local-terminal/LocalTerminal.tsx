import { useLookState } from "@/look/theme-choice";
import { drawnThemeId } from "@/look/theme-registry";
import "@xterm/xterm/css/xterm.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { FitAddon } from "@xterm/addon-fit";
import { ClipboardAddon } from "@xterm/addon-clipboard";
import { useXTerm } from "react-xtermjs";
import { toast } from "sonner";
import {
  getMacLineNavigationSequence,
  isMacClearKey,
} from "../lib/mac-line-navigation";
import {
  handleTerminalClipboardKeyEvent,
  createTerminalContextMenuHandler,
  createTerminalSelectionMouseUpHandler,
} from "../terminal/terminal-clipboard";
import { useTheme } from "@/look/use-theme";
import { RobustClipboardProvider } from "@/lib/clipboard-provider";
import { copyToClipboard, readFromClipboard } from "@/lib/clipboard";
import {
  readRecording,
  recordControl,
  recordingRefusal,
} from "@/features/session-recording/live";
import { RecordingMark } from "@/features/session-recording/RecordingMark";
import type { SessionRecording } from "@/types/session-recording/live";
import { pluginWsUrl } from "@/api/plugin-transport";
import { ComponentSlot } from "@/shell/ActionSlot";
import { isElectron } from "@/lib/electron";
import { resolveTermixThemeColors } from "../look/terminal-theme";
import {
  DEFAULT_TERMINAL_CONFIG,
  TERMINAL_FONTS,
} from "../look/terminal-themes";
import {
  ensureTerminalFontsLoaded,
  repaintTerminal,
} from "../look/terminal-global-styles";
import { usePluginApi, useTranslation } from "@/app-api";
import { TerminalContextMenu } from "../terminal-tools/TerminalContextMenu";
import { getDefaultAppearance } from "../terminal-api";
import { resolveTerminalFontFamily } from "../look/terminal-themes";
import {
  TERMINAL_OVERLAY_SLOT,
  type TerminalOverlayProps,
  type TerminalSessionMessage,
} from "../terminal/terminal-slots";
import { registerLocalSession, setActiveSession } from "../session-registry";
import { createTerminalInputAccess } from "../terminal/terminal-input-access";
import { CommandMarkMenu } from "../terminal/shell/CommandMarkMenu";
import { commandJumpDirection } from "../terminal/shell/jump-key";
import { useLocalShell } from "./use-local-shell";
import { ShellPicker, type ShellChoice } from "./ShellPicker";
import { wait } from "@/lib/wait";
import { loadRendererAddons } from "../terminal/terminal-renderers";
import { KittyKeyboard } from "../terminal/keyboard/kitty-keyboard";
import { HighlightLayer } from "../look/highlight-layer";
import { setLigatures } from "../look/ligatures";
import {
  loadTerminalClientSettings,
  peekTerminalClientSettings,
} from "../terminal-settings";

import { ConnectionScreen } from "@/components/connection/ConnectionScreen";
import { onSelectionRelease } from "../terminal/selection-release";
import { kit } from "@/components/kit-looks";
import { layoutDragging, onLayoutDragEnd } from "@/lib/layout-drag";
const INTEGRATION_WAIT_MS = 1_500;
const SHELL_KEY = "termix_localShell";

export function LocalTerminal({
  instanceId,
  isVisible,
  sessionId = instanceId,
  isFocusedPane = false,
  label,
  onClose,
}: {
  instanceId: string;
  isVisible: boolean;
  sessionId?: string;
  isFocusedPane?: boolean;
  label?: string;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  // Read via a ref inside the session-lifecycle effect below so a language
  // change (which gives react-i18next a new `t` identity) doesn't tear down
  // the running local shell and spawn a new session.
  const tRef = useRef(t);
  tRef.current = t;
  // Kept in a ref so a new callback identity doesn't restart the shell.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const appTheme = drawnThemeId(useTheme());
  const look = useLookState().response;
  const api = usePluginApi();
  // The same look as SSH terminals get from the user's host defaults.
  const [appearance, setAppearance] = useState<Awaited<
    ReturnType<typeof getDefaultAppearance>
  > | null>(null);
  const integrationRef = useRef<Promise<string> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const loaded = getDefaultAppearance(api);
    integrationRef.current = Promise.race([
      loaded.then((value) => value.shellIntegration).catch(() => "off"),
      // The shell opens without it when the server is slow to answer.
      wait(INTEGRATION_WAIT_MS).then(() => "off"),
    ]);
    loaded
      .then((value) => {
        if (!cancelled) setAppearance(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);
  const { instance: terminal, ref: xtermRef } = useXTerm();
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const kittyAllowedRef = useRef(true);
  kittyAllowedRef.current = appearance?.kittyKeyboard !== false;
  const socketRef = useRef<WebSocket | null>(null);
  const sendFrame = useCallback((payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);
  const sessionReadyRef = useRef(false);
  // The connection dropped while the shell ran, like after the computer slept.
  const [lost, setLost] = useState(false);
  // Counts up to open a new shell in the same tab.
  const [attempt, setAttempt] = useState(0);
  const sessionListenersRef = useRef(
    new Set<(message: TerminalSessionMessage) => void>(),
  );
  const sessionSeqRef = useRef(0);
  const emitSessionMessage = useCallback((raw: TerminalSessionMessage) => {
    const message = { ...raw, seq: ++sessionSeqRef.current };
    for (const listener of sessionListenersRef.current) {
      try {
        listener(message);
      } catch (error) {
        console.error("[local-terminal] overlay listener threw", error);
      }
    }
  }, []);
  const visibleRef = useRef(isVisible);
  visibleRef.current = isVisible;
  const outputListeners = useRef(new Set<(data: string) => void>());
  const focusFrameRef = useRef<number | null>(null);
  // The last shell picked on this computer.
  const [shell, setShell] = useState(
    () => localStorage.getItem(SHELL_KEY) ?? "default",
  );
  const [shells, setShells] = useState<ShellChoice[]>([]);
  const pickShell = useCallback((id: string) => {
    localStorage.setItem(SHELL_KEY, id);
    setShell(id);
  }, []);
  const [recording, setRecording] = useState<SessionRecording | null>(null);

  useEffect(() => {
    if (!terminal) return;
    const unregister = registerLocalSession(
      { id: sessionId, label: label || tRef.current("palette.localTerminal") },
      {
        isConnected: () =>
          sessionReadyRef.current &&
          socketRef.current?.readyState === WebSocket.OPEN,
        sendInput: (data) => sendFrame({ type: "input", data }),
        paste: (text) => terminal.paste(text),
        focus: () => terminal.focus(),
        subscribeOutput: (listener) => {
          outputListeners.current.add(listener);
          return () => {
            outputListeners.current.delete(listener);
          };
        },
      },
    );
    if (isFocusedPane) setActiveSession(sessionId);
    return unregister;
  }, [sessionId, label, terminal, sendFrame, isFocusedPane]);

  // The same overlay slot as SSH terminals, so plugins that work at the
  // prompt (a command editor) work here too. There is no host and no
  // connection flow: only the shell's own input.
  const overlayProps = useMemo<TerminalOverlayProps>(
    () => ({
      host: undefined,
      subscribe: (listener) => {
        sessionListenersRef.current.add(listener);
        return () => {
          sessionListenersRef.current.delete(listener);
        };
      },
      holdConnectTimeout: () => {},
      fail: (message) => terminal?.write(`\r\n\x1b[31m${message}\x1b[0m\r\n`),
      disconnect: () => socketRef.current?.close(),
      send: (type, data) => sendFrame({ type, data }),
      connectPayload: () => ({}),
      input: createTerminalInputAccess(terminal),
    }),
    [sendFrame, terminal],
  );

  const fit = useCallback(() => {
    const fitAddon = fitAddonRef.current;
    if (!terminal || !fitAddon) return;
    fitAddon.fit();
    sendFrame({ type: "resize", cols: terminal.cols, rows: terminal.rows });
  }, [sendFrame, terminal]);

  const { shellRef, timesRef, mark, closeMark } = useLocalShell(terminal, {
    appearance,
    isVisible,
    name: label || t("palette.localTerminal"),
    fit,
  });

  const focusWhenReady = useCallback(() => {
    if (!terminal || !sessionReadyRef.current || !visibleRef.current) return;
    if (focusFrameRef.current !== null) {
      cancelAnimationFrame(focusFrameRef.current);
    }
    focusFrameRef.current = requestAnimationFrame(() => {
      focusFrameRef.current = null;
      if (!sessionReadyRef.current || !visibleRef.current) return;
      fit();
      terminal.focus();
    });
  }, [fit, terminal]);

  useEffect(() => {
    if (!terminal) return;
    if (!appearance) {
      const font = TERMINAL_FONTS.find(
        (item) => item.value === DEFAULT_TERMINAL_CONFIG.fontFamily,
      );
      void ensureTerminalFontsLoaded(
        font?.value ?? TERMINAL_FONTS[0].value,
      ).then(() => repaintTerminal(terminal));
      terminal.options.theme = resolveTermixThemeColors("termix", appTheme);
      terminal.options.fontFamily =
        font?.fallback ?? TERMINAL_FONTS[0].fallback;
      terminal.options.fontSize = DEFAULT_TERMINAL_CONFIG.fontSize;
      return;
    }
    void ensureTerminalFontsLoaded(
      appearance.fontFamily || TERMINAL_FONTS[0].value,
    ).then(() => repaintTerminal(terminal));
    terminal.options.theme = resolveTermixThemeColors(
      appearance.theme,
      appTheme,
      appearance.customThemeColors,
    );
    terminal.options.fontFamily = resolveTerminalFontFamily(
      appearance.fontFamily,
    );
    terminal.options.fontSize = appearance.fontSize;
    terminal.options.cursorBlink = appearance.cursorBlink;
    terminal.options.cursorStyle = appearance.cursorStyle;
    terminal.options.scrollback = appearance.scrollback;
    terminal.options.letterSpacing = appearance.letterSpacing;
    terminal.options.lineHeight = appearance.lineHeight;
    terminal.options.minimumContrastRatio = appearance.minimumContrastRatio;
    setLigatures(terminal, !!appearance.fontLigatures);
    fit();
  }, [appTheme, look, appearance, fit, terminal]);

  useEffect(() => {
    if (!terminal || !isElectron()) return;
    const fitAddon = new FitAddon();
    const clipboardProvider = new RobustClipboardProvider();
    const clipboardAddon = new ClipboardAddon(undefined, clipboardProvider);
    fitAddonRef.current = fitAddon;
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(clipboardAddon);
    const userSettings = peekTerminalClientSettings()?.user;
    const renderers = loadRendererAddons(terminal, {
      gpuRendering: userSettings?.gpuRendering !== false,
      inlineImages: userSettings?.inlineImages !== false,
    });
    fitAddon.fit();

    async function writeTextToClipboard(text: string): Promise<boolean> {
      const ok = await copyToClipboard(text);
      if (!ok) toast.error(tRef.current("terminal.clipboardWriteFailed"));
      return ok;
    }

    async function readTextFromClipboard(): Promise<string> {
      const text = await readFromClipboard();
      if (!text) toast.error(tRef.current("terminal.clipboardReadFailed"));
      return text;
    }

    const clipboardActions = { writeTextToClipboard, readTextFromClipboard };

    terminal.options.allowProposedApi = true;
    const highlights = new HighlightLayer(terminal);
    void loadTerminalClientSettings(api)
      .then(({ user }) => {
        if (disposed) return;
        highlights.set(user.highlights);
        terminal.options.screenReaderMode = user.screenReaderMode === true;
      })
      .catch(() => {});

    const kitty = new KittyKeyboard(terminal, {
      enabled: () => kittyAllowedRef.current,
      reply: (data) => sendFrame({ type: "input", data }),
      macOptionIsMeta: () => !!terminal.options.macOptionIsMeta,
      send: (data, legacy) => {
        if (legacy !== null) shellRef.current?.noteInput(legacy);
        sendFrame({ type: "input", data });
      },
    });

    terminal.attachCustomKeyEventHandler((e: KeyboardEvent): boolean => {
      if (e.type === "keyup") kitty.handleKeyUp(e);
      if (e.type !== "keydown") return true;
      const sequence = getMacLineNavigationSequence(e);
      if (sequence) {
        e.preventDefault();
        e.stopPropagation();
        terminal.input(sequence, true);
        return false;
      }
      if (isMacClearKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        terminal.clear();
        return false;
      }
      const jump = commandJumpDirection(e);
      if (jump && shellRef.current?.marks.jump(jump)) {
        e.preventDefault();
        e.stopPropagation();
        return false;
      }
      // No native "paste" event listener here (unlike the SSH terminal), so
      // plain Ctrl/Cmd+V reads the clipboard explicitly rather than relying
      // on the browser's own paste event.
      const passed = handleTerminalClipboardKeyEvent(
        e,
        terminal,
        clipboardActions,
        { plainPasteMode: "explicit" },
      );
      return passed && !kitty.handleKeyDown(e);
    });

    const handleContextMenu = createTerminalContextMenuHandler(
      terminal,
      clipboardActions,
      { onMenu: setMenuAt },
    );
    const element = xtermRef.current;
    element?.addEventListener("contextmenu", handleContextMenu);
    const stopSelectionWatch = element
      ? onSelectionRelease(
          element,
          createTerminalSelectionMouseUpHandler(terminal, clipboardActions),
        )
      : () => {};

    let disposed = false;
    let ended = false;
    setRecording(null);
    setLost(false);
    sessionReadyRef.current = false;
    shellRef.current?.restart();
    const input = terminal.onData((data) => {
      shellRef.current?.noteInput(data);
      sendFrame({ type: "input", data });
    });

    const query = new URLSearchParams({
      cols: String(terminal.cols),
      rows: String(terminal.rows),
      shell,
    });
    (integrationRef.current ?? Promise.resolve("off"))
      .then((integration) => {
        query.set("integration", integration);
        return pluginWsUrl("ssh-terminal", `/local-terminal?${query}`, {
          origin: "local",
        });
      })
      .then((target) => {
        if (disposed) return;
        if (!target)
          throw new Error(tRef.current("terminal.localBackendUnreachable"));
        const socket = new WebSocket(target.url, target.protocols);
        socketRef.current = socket;
        socket.onclose = socket.onerror = () => {
          if (disposed || socketRef.current !== socket) return;
          sessionReadyRef.current = false;
          setRecording(null);
          if (!ended) setLost(true);
        };
        socket.onmessage = (event) => {
          if (disposed || socketRef.current !== socket) return;
          let frame: Record<string, unknown>;
          try {
            frame = JSON.parse(String(event.data));
          } catch {
            return;
          }
          if (frame.type === "shells" && Array.isArray(frame.shells)) {
            setShells(frame.shells as ShellChoice[]);
          } else if (frame.type === "data" && typeof frame.data === "string") {
            timesRef.current?.beforeWrite(frame.data);
            terminal.write(frame.data);
            for (const listener of outputListeners.current)
              listener(frame.data);
          } else if (frame.type === "recording") {
            setRecording(readRecording(frame));
          } else if (frame.type === "exit") {
            ended = true;
            sessionReadyRef.current = false;
            emitSessionMessage({ type: "session_closed" });
            // Close the tab when the shell ends, like SSH sessions do.
            if (onCloseRef.current) {
              onCloseRef.current();
              return;
            }
            terminal.write(
              `

[33m${tRef.current("terminal.processExited", { code: String(frame.exitCode) })}[0m

`,
            );
          } else if (frame.type === "error") {
            ended = true;
            terminal.write(`

[31m${recordingRefusal(frame) ?? String(frame.message)}[0m

`);
          } else if (frame.type === "started") {
            sendFrame({ type: "ready" });
            sessionReadyRef.current = true;
            focusWhenReady();
          }
        };
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        terminal.write(`

[31m${message}[0m

`);
      });

    const observer = new ResizeObserver(() => {
      if (!layoutDragging()) fit();
    });
    if (xtermRef.current) observer.observe(xtermRef.current);
    const stopDragWatch = onLayoutDragEnd(fit);
    return () => {
      disposed = true;
      sessionReadyRef.current = false;
      if (focusFrameRef.current !== null) {
        cancelAnimationFrame(focusFrameRef.current);
        focusFrameRef.current = null;
      }
      terminal.attachCustomKeyEventHandler(() => true);
      kitty.dispose();
      highlights.dispose();
      observer.disconnect();
      stopDragWatch();
      input.dispose();
      element?.removeEventListener("contextmenu", handleContextMenu);
      stopSelectionWatch();
      clipboardProvider.dispose();
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
      fitAddonRef.current = null;
      renderers.dispose();
      fitAddon.dispose();
    };
  }, [
    api,
    attempt,
    emitSessionMessage,
    fit,
    focusWhenReady,
    instanceId,
    sendFrame,
    shell,
    shellRef,
    terminal,
    timesRef,
    xtermRef,
  ]);

  // A hidden tab's renderer is paused, so draw everything again on show.
  useLayoutEffect(() => {
    if (isVisible && terminal) repaintTerminal(terminal);
  }, [isVisible, terminal]);

  useEffect(() => {
    if (!isVisible) return;
    focusWhenReady();
  }, [focusWhenReady, isVisible]);

  return (
    <div className={`flex h-full w-full flex-col ${kit.content}`}>
      <ShellPicker shells={shells} value={shell} onChange={pickShell} />
      <div className="relative min-h-0 flex-1">
        <div
          ref={xtermRef}
          dir="ltr"
          translate="no"
          className="h-full w-full"
        />
        <ComponentSlot
          slotId={TERMINAL_OVERLAY_SLOT}
          when={{ host: undefined }}
          props={overlayProps as unknown as Record<string, unknown>}
        />
        {lost && (
          <ConnectionScreen
            overlay
            status="disconnected"
            host={label || t("palette.localTerminal")}
            disconnectedMessage={t("connection.lost")}
            onManualRetry={() => setAttempt((count) => count + 1)}
            onClose={onClose}
          />
        )}
        <RecordingMark recording={recording} tabId={sessionId} />
        {mark && shellRef.current && (
          <CommandMarkMenu
            view={mark}
            marks={shellRef.current.marks}
            onClose={() => {
              closeMark();
              setTimeout(() => terminal?.focus(), 0);
            }}
          />
        )}
        <TerminalContextMenu
          at={menuAt}
          onClose={() => {
            setMenuAt(null);
            setTimeout(() => terminal?.focus(), 0);
          }}
          actions={{
            hasSelection: terminal?.hasSelection() ?? false,
            onCopy: () => void copyToClipboard(terminal?.getSelection() ?? ""),
            onPaste: () => {
              void readFromClipboard().then((text) => {
                if (text) terminal?.paste(text);
              });
            },
            onSelectAll: () => terminal?.selectAll(),
            record: recordControl(recording, (on) =>
              sendFrame({ type: "set_recording", on }),
            ),
          }}
        />
      </div>
    </div>
  );
}
