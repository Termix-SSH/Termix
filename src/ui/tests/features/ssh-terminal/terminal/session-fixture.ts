import { vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { TerminalSession } from "../../../../features/ssh-terminal/terminal/session/terminal-session";
import type { SessionEnv } from "../../../../features/ssh-terminal/terminal/session/session-types";
import { DEFAULT_TERMINAL_CONFIG } from "../../../../features/ssh-terminal/look/terminal-themes";
import { handleSocketMessage } from "../../../../features/ssh-terminal/terminal/session/socket-messages";
import type { TerminalHostConfig } from "../../../../features/ssh-terminal/terminal/terminal-types";

export function fixture(host: Partial<TerminalHostConfig> = {}) {
  const config = { ip: "localhost", username: "test", port: 22, ...host };
  const confirm = vi.fn(async () => false);
  const close = vi.fn();
  const session = new TerminalSession(
    {
      hostConfig: config,
      isVisible: false,
      isQuickConnect: false,
      disableAutoFocus: true,
      splitScreen: false,
      onClose: close,
    },
    {
      t: (key: string) => key,
      config: { ...DEFAULT_TERMINAL_CONFIG },
      user: {},
      addLog: vi.fn(),
      confirm,
      savedHosts: [],
      toolButtons: [],
      dockIds: [],
    } as unknown as SessionEnv,
  );
  const socket = { readyState: 1, send: vi.fn(), close: vi.fn() };
  const ws = socket as unknown as WebSocket;
  session.ws = ws;
  const term = new Terminal({ cols: 80, rows: 24 });
  session.term = term;
  function message(type: string, fields = {}) {
    handleSocketMessage(session, { type, ...fields }, ws, {
      drawn: vi.fn(),
      dispose: vi.fn(),
    });
  }
  return { session, term, ws, socket, message, close, confirm };
}
