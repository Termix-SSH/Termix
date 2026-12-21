import { afterEach, describe, expect, it, vi } from "vitest";
import { fixture } from "./session-fixture";
afterEach(() => vi.useRealTimers());
import { Terminal } from "@xterm/xterm";
import { onOpen } from "../../../../features/ssh-terminal/terminal/session/connection";
const write = (terminal: Terminal, data: string) =>
  new Promise<void>((resolve) => terminal.write(data, resolve));
let terminal: Terminal;

afterEach(() => terminal?.dispose());

function open(restoredSessionId: string | null = null, shareId?: string) {
  const { session, ws, socket } = fixture({ joinShareId: shareId });
  session.term = terminal;
  session.sessionId = restoredSessionId;
  onOpen(session, ws, 80, 24, session.props.hostConfig);
  session.clearTimers();
  return JSON.parse(socket.send.mock.calls[1][0]);
}

describe("mouse reporting across SSH reconnects", () => {
  it.each([false, true])(
    "clears stale tracking before a fresh SSH session (clear screen=%s)",
    async (clear) => {
      terminal = new Terminal({ cols: 80, rows: 24 });
      await write(terminal, "saved output\r\n\x1b[?1003h\x1b[?1006h");
      if (clear) terminal.clear();
      // clear() only changes the viewport; the dead tmux client's modes remain.
      expect(terminal.modes.mouseTrackingMode).toBe("any");
      expect(open().type).toBe("connectToHost");
      await write(terminal, "\0");
      expect(terminal.modes.mouseTrackingMode).toBe("none");
      if (!clear)
        expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe(
          "saved output",
        );
      // Reattaching tmux on the fresh SSH shell can turn reporting on normally.
      await write(terminal, "\x1b[?1002h\x1b[?1006h");
      expect(terminal.modes.mouseTrackingMode).toBe("drag");
    },
  );

  it.each(["attachSession", "joinSharedSession"])(
    "preserves a live session's modes during %s",
    async (type) => {
      terminal = new Terminal({ cols: 80, rows: 24 });
      await write(terminal, "\x1b[?1003h\x1b[?1006h");
      const request =
        type === "attachSession" ? open("live-session") : open(null, "share-1");
      expect(request.type).toBe(type);
      await write(terminal, "\0");
      expect(terminal.modes.mouseTrackingMode).toBe("any");
    },
  );
});
