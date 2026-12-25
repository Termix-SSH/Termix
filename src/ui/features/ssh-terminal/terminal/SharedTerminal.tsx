import { drawnThemeId } from "@/look/theme-registry";
import { useLookState } from "@/look/theme-choice";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { useTheme } from "@/components/use-theme";
import { readRecording } from "@/features/session-recording/live";
import { pluginWsUrl } from "@/lib/plugin-transport";
import type { SharedViewerProps } from "@/types/session-sharing/viewer";
import { resolveTermixThemeColors } from "../look/terminal-theme";
import {
  DEFAULT_TERMINAL_CONFIG,
  resolveTerminalFontFamily,
} from "../look/terminal-themes";
import { loadRendererAddons } from "./terminal-renderers";

const PING_INTERVAL_MS = 30_000;
const MIN_FONT = 4;

/**
 * Programs ask a terminal about itself and it answers as if typed. The
 * owner's terminal already does, so a second answer would land in the shell.
 */
function keepQuiet(terminal: Terminal): void {
  const { parser } = terminal;
  const quiet = () => true;
  for (const id of [
    { final: "c" },
    { prefix: ">", final: "c" },
    { prefix: "=", final: "c" },
    { final: "n" },
    { prefix: "?", final: "n" },
    { prefix: ">", final: "q" },
    { intermediates: "$", final: "p" },
    { prefix: "?", intermediates: "$", final: "p" },
  ]) {
    parser.registerCsiHandler(id, quiet);
  }
  parser.registerDcsHandler({ intermediates: "$", final: "q" }, quiet);
  for (const color of [4, 10, 11, 12]) {
    parser.registerOscHandler(color, (data) => data.includes("?"));
  }
}

/**
 * Someone else's terminal, drawn at their size and made smaller to fit. The
 * server decides what this socket may send.
 */
export function SharedTerminal({
  token,
  control,
  origin,
  isVisible,
  onReady,
  onClosed,
  onRecording,
}: SharedViewerProps) {
  const box = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const appTheme = drawnThemeId(useTheme());
  const look = useLookState().response;
  const colors = resolveTermixThemeColors("termix", appTheme, null);
  const colorsRef = useRef(colors);
  colorsRef.current = colors;
  const callbacks = useRef({ onReady, onClosed, onRecording });
  callbacks.current = { onReady, onClosed, onRecording };

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const fontSize = DEFAULT_TERMINAL_CONFIG.fontSize;
    const terminal = new Terminal({
      allowProposedApi: true,
      disableStdin: !control,
      cursorBlink: false,
      fontSize,
      fontFamily: resolveTerminalFontFamily(DEFAULT_TERMINAL_CONFIG.fontFamily),
      scrollback: DEFAULT_TERMINAL_CONFIG.scrollback,
      theme: colorsRef.current,
    });
    terminalRef.current = terminal;
    keepQuiet(terminal);
    element.setAttribute("translate", "no");
    terminal.open(element);
    const renderers = loadRendererAddons(terminal, {
      gpuRendering: true,
      inlineImages: false,
    });

    const fit = () => {
      const screen = element.querySelector<HTMLElement>(".xterm-screen");
      const size = terminal.options.fontSize ?? fontSize;
      if (!screen?.offsetWidth || !element.clientWidth) return;
      const room = Math.min(
        element.clientWidth / screen.offsetWidth,
        element.clientHeight / screen.offsetHeight,
      );
      const next = Math.floor(size * room * 2) / 2;
      terminal.options.fontSize = Math.min(fontSize, Math.max(MIN_FONT, next));
    };
    const resize = new ResizeObserver(fit);
    resize.observe(element);

    let socket: WebSocket | null = null;
    let ping: ReturnType<typeof setInterval> | undefined;
    let over = false;
    const send = (message: object) => {
      if (socket?.readyState === WebSocket.OPEN)
        socket.send(JSON.stringify(message));
    };
    const close = () => {
      if (over) return;
      over = true;
      clearInterval(ping);
      callbacks.current.onClosed();
    };

    void pluginWsUrl("ssh-terminal", "/terminal", {
      origin,
      login: false,
    }).then((target) => {
      if (over) return;
      if (!target) return close();
      const join = target.url.includes("?") ? "&" : "?";
      socket = new WebSocket(
        `${target.url}${join}shareToken=${encodeURIComponent(token)}`,
      );
      ping = setInterval(() => send({ type: "ping" }), PING_INTERVAL_MS);
      socket.onmessage = (event) => {
        let message: Record<string, unknown>;
        try {
          message = JSON.parse(String(event.data));
        } catch {
          return;
        }
        switch (message.type) {
          case "resized": {
            const cols = Number(message.cols);
            const rows = Number(message.rows);
            if (cols > 0 && rows > 0) {
              terminal.resize(cols, rows);
              requestAnimationFrame(fit);
            }
            break;
          }
          case "data":
            if (typeof message.data === "string") terminal.write(message.data);
            break;
          case "connected":
            callbacks.current.onReady();
            break;
          case "recording":
            callbacks.current.onRecording(readRecording(message));
            break;
          case "session_ended":
          case "disconnected":
          case "sessionTerminatedByOwner":
            socket?.close();
            close();
            break;
        }
      };
      socket.onclose = close;
    });

    if (control) {
      terminal.onData((data) => send({ type: "input", data }));
      terminal.focus();
    }

    return () => {
      over = true;
      clearInterval(ping);
      resize.disconnect();
      renderers.dispose();
      socket?.close();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, [token, control, origin]);

  useEffect(() => {
    if (terminalRef.current)
      terminalRef.current.options.theme = resolveTermixThemeColors(
        "termix",
        appTheme,
        null,
      );
  }, [appTheme, look]);

  useEffect(() => {
    if (isVisible && control) terminalRef.current?.focus();
  }, [isVisible, control]);

  return (
    <div
      className="h-full w-full"
      style={{ backgroundColor: colors.background }}
    >
      <div ref={box} dir="ltr" className="h-full w-full overflow-hidden" />
    </div>
  );
}
