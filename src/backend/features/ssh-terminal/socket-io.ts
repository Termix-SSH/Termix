import { collectExec } from "../shared/exec.js";
import { toTerminalDimension } from "../shared/socket-messages.js";
import { asObject, asString } from "../../utils/values.js";
import { decodeZmodemInput } from "./zmodem.js";
import { WebSocket } from "ws";

import { SHELL_CWD_COMMAND } from "./shell-cwd.js";

import { escapeSingleQuoted } from "../../../types/shell-quote.js";

import { sessionOf } from "./connection-state.js";
import type { ResizeData, TerminalConnection } from "./terminal-connection.js";

export function onInput(c: TerminalConnection, data: unknown) {
  const session = sessionOf(c);
  if (typeof data !== "string" || !session) return;
  c.sessionManager.bufferInput(session.id, data);
  if (session.shellSetup?.input(data)) return;
  session.sshStream?.write(data);
}

export function onZmodemInput(c: TerminalConnection, data: unknown) {
  const bytes = decodeZmodemInput(data);
  if (bytes) sessionOf(c)?.sshStream?.write(bytes);
}

export function onGetCwd(c: TerminalConnection, _data: unknown) {
  const activeConn = sessionOf(c)?.sshConn;
  if (!activeConn) {
    c.ws.send(JSON.stringify({ type: "cwd", path: "/" }));
    return;
  }
  void collectExec(
    (cmd, callback) =>
      activeConn.exec(cmd, (err, stream) => callback(err ?? undefined, stream)),
    SHELL_CWD_COMMAND,
  ).then((result) => {
    const cwd = result.stdout.toString("utf-8").trim() || "/";
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify({ type: "cwd", path: cwd }));
    }
  });
}

export function onOpenFileInEditor(c: TerminalConnection, data: unknown) {
  const requestedPath = asString(asObject(data).path);
  const activeConn = sessionOf(c)?.sshConn;
  if (!activeConn || !requestedPath) {
    c.ws.send(
      JSON.stringify({
        type: "open_file_in_editor",
        path: requestedPath || "/",
      }),
    );
    return;
  }
  const escapedPath = escapeSingleQuoted(requestedPath);
  activeConn.exec(
    `realpath '${escapedPath}' 2>/dev/null || echo '${escapedPath}'`,
    (err, execStream) => {
      if (err) {
        c.ws.send(
          JSON.stringify({
            type: "open_file_in_editor",
            path: requestedPath,
          }),
        );
        return;
      }
      let stdout = "";
      execStream.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf-8");
      });
      execStream.stderr.on("data", () => {});
      execStream.on("close", () => {
        const resolvedPath = stdout.trim() || requestedPath;
        if (c.ws.readyState === WebSocket.OPEN) {
          c.ws.send(
            JSON.stringify({
              type: "open_file_in_editor",
              path: resolvedPath,
            }),
          );
        }
      });
    },
  );
}

export function handleResize(c: TerminalConnection, data: Partial<ResizeData>) {
  const cols = toTerminalDimension(data?.cols);
  const rows = toTerminalDimension(data?.rows);
  if (!cols || !rows) return;
  // The shell opens with the size the window has by then.
  if (c.attempt) Object.assign(c.attempt.connectData, { cols, rows });
  const session = sessionOf(c);
  // Without a shell yet, the new size is applied once it opens.
  if (!session?.sshStream) return;
  if (cols === session.cols && rows === session.rows) return;
  session.sshStream.setWindow(rows, cols, rows, cols);
  c.sessionManager.resizeSession(session.id, cols, rows);
}
