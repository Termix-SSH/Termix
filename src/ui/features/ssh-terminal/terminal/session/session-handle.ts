import type { ToolEntry } from "@/features/ssh-terminal/terminal/terminal-types";
import { recordControl } from "@/features/session-recording/live";
import type { ConnectionDetails } from "@/types/connection-details";
import { shareAction } from "@/features/session-sharing/sharing-store";
import type { SessionBase } from "./session-base";
import { kittyFromLegacy } from "../keyboard/kitty-encode";
import type { TerminalHandle, TerminalToolView } from "../terminal-types";
import type { TerminalOverlayProps, TerminalSlotApi } from "../terminal-slots";
import { confirmPaste } from "./clipboard";
import { fillPasswordAtPrompt } from "./password-fill";
import { pasteClipboardImage, pickImage, uploadDroppedFiles } from "./uploads";
import { createTerminalInputAccess } from "../terminal-input-access";
import { getTerminalBufferText } from "../terminal-buffer-text";
import { readBufferLines } from "../../terminal-tools/buffer-lines";
import { noteWatchInput } from "../../terminal-tools/watch/watch-store";
import { invokeAction } from "@/app-api";
import {
  ImageIcon,
  PasteIcon,
  SignOutIcon,
  ToolsIcon,
  UploadIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/components/icons";

function requestCwd(s: SessionBase): Promise<string | null> {
  const socket = s.ws;
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.cwdWaiters = s.cwdWaiters.filter((waiter) => waiter !== done);
      resolve(null);
    }, 4000);
    const done = (path: string) => {
      clearTimeout(timer);
      resolve(path);
    };
    s.cwdWaiters.push(done);
    socket.send(JSON.stringify({ type: "get_cwd" }));
  });
}

/** Ctrl+click and the menu: files at the shell's directory. */
export function openFilesAtCwd(s: SessionBase): void {
  const folder = s.shell?.folder();
  if (folder) {
    s.props.onOpenFileManager?.(folder);
    return;
  }
  if (!s.send({ type: "get_cwd" })) s.props.onOpenFileManager?.("/");
}

/** Where a copy of this terminal should start. Null for its usual folder. */
async function movedTo(s: SessionBase): Promise<string | null> {
  if (!s.shell?.knowsFolders()) return null;
  return s.shell.folder() === null ? requestCwd(s) : s.shell.movedTo();
}

/** Where a saved workspace opens this terminal. Null when it is not known. */
async function folderToSave(s: SessionBase): Promise<string | null> {
  const { link, initialPath } = s.props;
  if (link) return null;
  const folder = s.shell?.folder();
  if (folder) return initialPath ? folder : (s.shell?.movedTo() ?? null);
  const cwd = s.state.isConnected ? await requestCwd(s) : null;
  // The server answers "/" when it could not find out.
  return cwd && cwd !== "/" ? cwd : (initialPath ?? null);
}

function measureDelay(s: SessionBase): Promise<number | undefined> {
  const ws = s.ws;
  if (!s.state.isConnected || ws?.readyState !== WebSocket.OPEN) {
    return Promise.resolve(undefined);
  }
  const id = ++s.delayId;
  const start = performance.now();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.delayWaiters.delete(id);
      resolve(undefined);
    }, 6000);
    s.delayWaiters.set(id, (sshMs) => {
      clearTimeout(timer);
      resolve(
        sshMs === null ? undefined : Math.round(performance.now() - start),
      );
    });
    ws.send(JSON.stringify({ type: "ping", data: { id } }));
  });
}

function connectionDetails(s: SessionBase): Promise<ConnectionDetails | null> {
  const ws = s.ws;
  if (!s.state.isConnected || ws?.readyState !== WebSocket.OPEN) {
    return Promise.resolve(null);
  }
  const id = ++s.delayId;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      s.detailsWaiters.delete(id);
      resolve(null);
    }, 6000);
    s.detailsWaiters.set(id, (details) => {
      clearTimeout(timer);
      resolve(details);
    });
    ws.send(JSON.stringify({ type: "connection_details", data: { id } }));
  });
}

export function openToolView(s: SessionBase, view: TerminalToolView): void {
  if (view === "find" || view === "findAll") {
    s.search.open(view === "findAll");
  } else if (view === "watch") {
    s.set({ showWatch: true });
  } else if (view === "sendKey") {
    s.set({ customKeyOpen: true });
  } else if (view === "commandBox") {
    s.set({ commandBox: s.state.commandBox + 1 });
  } else {
    const t = s.t;
    void s.env
      .confirm({
        title: t("terminalTools.fix.resetShellTitle"),
        description: t("terminalTools.fix.resetShellDescription"),
        confirmLabel: t("terminalTools.fix.resetShell"),
        cancelLabel: t("common.cancel"),
        destructive: false,
      })
      .then((ok) => {
        if (ok) s.sendUserInput("stty sane; reset\r");
        return ok;
      });
  }
}

function zoomTools(s: SessionBase): ToolEntry[] {
  return [
    {
      key: "zoomIn",
      group: "session",
      icon: ZoomInIcon,
      label: s.t("terminal.zoomIn"),
      run: () => s.changeFontSize(1),
    },
    {
      key: "zoomOut",
      group: "session",
      icon: ZoomOutIcon,
      label: s.t("terminal.zoomOut"),
      run: () => s.changeFontSize(-1),
    },
  ];
}

/** Session entries for the tools menu, only while connected to a host or line. */
export function extraTools(s: SessionBase): ToolEntry[] {
  const { isConnected, isTmuxAttached, recording } = s.state;
  const { host, link } = s.props;
  if (!isConnected) return [];
  const record: ToolEntry = {
    key: "record",
    group: "session",
    ...recordControl(recording, (on) => {
      void s.send({ type: "set_recording", data: { on } });
      // The menu hands focus back to its button once it closes.
      setTimeout(() => s.handle.focus(), 50);
    }),
  };
  if (link) {
    const own = link.tools?.() ?? [];
    return [
      ...own.map((tool): ToolEntry => ({ ...tool, group: "session" })),
      ...zoomTools(s),
      record,
    ];
  }
  if (!host) return [];
  const t = s.t;
  const share = shareAction(s.slotApi.getShareTarget(), host);
  const tools: ToolEntry[] = [
    ...zoomTools(s),
    record,
    ...(share ? [{ key: "share", group: "session" as const, ...share }] : []),
    {
      key: "sendFile",
      group: "session",
      icon: UploadIcon,
      label: t("terminal.sendFile"),
      run: () => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        input.onchange = () =>
          void uploadDroppedFiles(s, Array.from(input.files ?? []));
        input.click();
      },
    },
    {
      key: "uploadImage",
      group: "session",
      icon: ImageIcon,
      label: t("terminalToolbar.upload"),
      run: () => pickImage(s),
    },
    {
      key: "pasteImage",
      group: "session",
      icon: PasteIcon,
      label: t("terminalToolbar.paste"),
      run: () => void pasteClipboardImage(s),
    },
  ];
  if (isTmuxAttached) {
    tools.push({
      key: "detachTmux",
      group: "session",
      icon: SignOutIcon,
      label: t("terminalToolbar.detachTmuxDescription"),
      run: () => void s.send({ type: "tmux_detach" }),
    });
  }
  for (const button of s.env.toolButtons) {
    tools.push({
      key: button.actionId,
      group: "session",
      icon: button.icon ?? ToolsIcon,
      label: t(button.titleKey),
      run: () => void invokeAction(button.actionId, s.slotApi),
    });
  }
  return tools;
}

/** What "terminal.toolbar" and "terminal.sidePanel" contributions get. */
export function createSlotApi(s: SessionBase): TerminalSlotApi {
  return {
    get host() {
      return s.props.host;
    },
    getBufferText: () => getTerminalBufferText(s.term),
    sessionId: () => s.sessionId,
    openSidePanel: (panelId, props) =>
      s.set({ dock: { id: panelId, props: props ?? {} } }),
    runCommand: (command) => s.runCommand(command),
    getShareTarget: () => {
      const hc = s.props.hostConfig;
      return s.state.isConnected &&
        !s.props.isQuickConnect &&
        typeof hc.id === "number" &&
        s.sessionId
        ? {
            hostId: hc.id,
            sessionId: s.sessionId,
            protocol: "ssh" as const,
            tabInstanceId: hc.instanceId,
            origin: s.sessionOrigin,
          }
        : null;
    },
  };
}

/** What "terminal.overlay" contributions (sign-in helpers) get. */
export function createOverlayProps(
  s: SessionBase,
  backgroundColor: string,
): TerminalOverlayProps {
  return {
    host: s.props.host,
    backgroundColor,
    subscribe: (listener) => {
      s.sessionListeners.add(listener);
      const missed = [...(s.connectMessages ?? [])];
      if (s.lastParticipants) missed.push(s.lastParticipants);
      if (missed.length > 0) {
        queueMicrotask(() => {
          for (const message of missed) {
            if (!s.sessionListeners.has(listener)) return;
            listener(message);
          }
        });
      }
      return () => {
        s.sessionListeners.delete(listener);
      };
    },
    holdConnectTimeout: (held) => {
      if (held) {
        s.connectTimeoutHolds += 1;
        s.clearConnectTimer();
      } else {
        s.connectTimeoutHolds = Math.max(0, s.connectTimeoutHolds - 1);
      }
    },
    fail: (message) => {
      s.setError(message);
      s.ws?.close();
    },
    disconnect: () => s.ws?.close(),
    send: (type, data) => void s.send({ type, data }),
    connectPayload: () => ({
      hostId: s.props.hostConfig.id,
      cols: s.term?.cols || 80,
      rows: s.term?.rows || 24,
      hostConfig: s.currentHostConfig,
    }),
    input: createTerminalInputAccess(s.term),
  };
}

/** The ref API other parts of the app drive the terminal with. */
export function createSessionHandle(s: SessionBase): TerminalHandle {
  return {
    disconnect: () => s.disconnect(),
    reconnect: () => s.reconnect(),
    reconnectIfDisconnected: () => {
      if (
        !s.term ||
        s.state.isConnected ||
        s.stopped ||
        s.connecting ||
        s.isReconnecting ||
        s.reconnectTimer !== null
      )
        return false;
      s.reconnect();
      return true;
    },
    isConnected: () => s.state.isConnected,
    isConnecting: () => s.state.isConnecting,
    subscribeConnection: (listener) => {
      let prev = s.state;
      return s.store.subscribe(() => {
        const next = s.state;
        const changed =
          next.isConnected !== prev.isConnected ||
          next.isConnecting !== prev.isConnecting;
        prev = next;
        if (changed) listener();
      });
    },
    connectedSince: () => (s.state.isConnected ? s.connectedAt : undefined),
    delay: () => measureDelay(s),
    connectionDetails: () => connectionDetails(s),
    fit: () => s.performFit(false),
    focus: () => s.term?.focus(),
    sendInput: (data) => void s.send({ type: "input", data }),
    typeInput: (data) => s.sendUserInput(data),
    typeKey: (data) => {
      const encoded = kittyFromLegacy(data, s.kitty?.flags() ?? 0);
      if (s.send({ type: "input", data: encoded })) s.mirrorInput(data);
    },
    injectInput: (data) => {
      if (s.ws?.readyState !== WebSocket.OPEN) return;
      s.tracker.track(data);
      const tabId = s.props.sessionTabId;
      if (tabId) noteWatchInput(tabId);
      s.send({ type: "input", data });
    },
    subscribeOutput: (listener) => {
      s.outputListeners.add(listener);
      return () => s.outputListeners.delete(listener);
    },
    paste: async (text, options) => {
      if (options?.mirror && !(await confirmPaste(s, text))) return;
      // xterm's paste comes back through onData right away.
      s.suppressMirror = !options?.mirror;
      try {
        s.term?.paste(text);
      } finally {
        s.suppressMirror = false;
      }
    },
    notifyResize: () => {
      const term = s.term;
      if (!term) return;
      s.scheduleNotify(term.cols, term.rows);
      s.hardRefresh();
    },
    refresh: () => s.hardRefresh(),
    getApplicationCursorKeysMode: () =>
      s.term?.modes?.applicationCursorKeysMode ?? false,
    hasShell: () => !s.props.link,
    extraTools: () => extraTools(s),
    getShareTarget: () => s.slotApi.getShareTarget(),
    openSidePanel: (panelId, props) =>
      s.set({ dock: { id: panelId, props: props ?? {} } }),
    openFileManager: () => openFilesAtCwd(s),
    getCwd: () => {
      const folder = s.shell?.folder();
      return folder ? Promise.resolve(folder) : requestCwd(s);
    },
    shellFolder: () => s.shell?.movedTo() ?? null,
    movedTo: () => movedTo(s),
    folderToSave: () => folderToSave(s),
    hasCommands: () => s.shell?.marks.has() ?? false,
    jumpToCommand: (direction) => s.shell?.marks.jump(direction) ?? false,
    lastOutput: () => {
      const mark = s.shell?.marks.last();
      return mark ? (s.shell?.marks.text(mark) ?? "") : null;
    },
    getInputModes: () => ({
      applicationCursor: s.term?.modes?.applicationCursorKeysMode ?? false,
      bracketedPaste: s.term?.modes?.bracketedPasteMode ?? false,
      backspace:
        s.env.config.backspaceMode === "control-h" ? "control-h" : "normal",
    }),
    isAtPasswordPrompt: () => s.passwordInput,
    fillPassword: () => fillPasswordAtPrompt(s),
    readBufferLines: () =>
      s.term ? readBufferLines(s.term.buffer.active) : [],
    getSelection: () => s.term?.getSelection() ?? "",
    revealLines: (firstRow, lastRow) => {
      s.term?.scrollToLine(firstRow);
      s.term?.selectLines(firstRow, lastRow);
    },
    clearScrollback: () => {
      s.term?.clearSelection();
      s.term?.clear();
    },
    resetDisplay: () => {
      s.term?.reset();
      s.kitty?.reset();
      s.shell?.marks.clear();
      s.times?.clear();
      s.hardRefresh();
    },
    openTool: (view) => openToolView(s, view),
  };
}
