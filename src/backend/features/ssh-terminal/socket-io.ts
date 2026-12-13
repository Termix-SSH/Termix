import type { ResizeData } from "./terminal-connection.js";
import { toTerminalDimension } from "./helpers.js";
import { decodeZmodemInput } from "./zmodem.js";
import { WebSocket } from "ws";

import { asObject, asString } from "./helpers.js";

import { SHELL_CWD_COMMAND } from "./shell-cwd.js";

import { escapeSingleQuoted } from "../../../types/shell-quote.js";

import type { TerminalConnection } from "./terminal-connection.js";

export function onInput(c: TerminalConnection, data: unknown) {
  if (typeof data !== "string") return;
  const inputData = data;
  if (c.currentSessionId) {
    c.sessionManager.bufferInput(c.currentSessionId, inputData);
  }
  const inputStream =
    c.sessionManager.getSession(c.currentSessionId)?.sshStream ?? c.sshStream;
  if (inputStream) {
    if (inputData === "\t") {
      inputStream.write(inputData);
    } else if (typeof inputData === "string" && inputData.startsWith("\x1b")) {
      inputStream.write(inputData);
    } else {
      try {
        inputStream.write(Buffer.from(inputData, "utf8"));
      } catch (error) {
        c.sshLogger.error("Error writing input to SSH stream", error, {
          operation: "ssh_input_encoding",
          userId: c.userId,
          dataLength: inputData.length,
        });
        inputStream.write(Buffer.from(inputData, "latin1"));
      }
    }
  }
}

export function onZmodemInput(c: TerminalConnection, data: unknown) {
  const bytes = decodeZmodemInput(data);
  const zStream =
    c.sessionManager.getSession(c.currentSessionId)?.sshStream ?? c.sshStream;
  if (bytes && zStream) zStream.write(bytes);
}

export function onGetCwd(c: TerminalConnection, data: unknown) {
  const activeConn =
    c.sessionManager.getSession(c.currentSessionId)?.sshConn ?? c.sshConn;
  if (!activeConn) {
    c.ws.send(JSON.stringify({ type: "cwd", path: "/" }));
    return;
  }
  activeConn.exec(SHELL_CWD_COMMAND, (err, execStream) => {
    if (err) {
      c.ws.send(JSON.stringify({ type: "cwd", path: "/" }));
      return;
    }
    let stdout = "";
    execStream.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    execStream.stderr.on("data", () => {});
    execStream.on("close", () => {
      const cwd = stdout.trim() || "/";
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(JSON.stringify({ type: "cwd", path: cwd }));
      }
    });
  });
}

export function onOpenFileInEditor(c: TerminalConnection, data: unknown) {
  const requestedPath = asString(asObject(data).path);
  const activeConn =
    c.sessionManager.getSession(c.currentSessionId)?.sshConn ?? c.sshConn;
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

export function handleResize(c: TerminalConnection, data: ResizeData) {
  const cols = toTerminalDimension(data?.cols);
  const rows = toTerminalDimension(data?.rows);
  if (!cols || !rows) return;

  const resizeStream =
    c.sessionManager.getSession(c.currentSessionId)?.sshStream ?? c.sshStream;
  if (resizeStream && resizeStream.setWindow) {
    resizeStream.setWindow(rows, cols, rows, cols);
    const session = c.sessionManager.getSession(c.currentSessionId);
    if (session) {
      c.sessionManager.resizeSession(session.id, cols, rows);
    }
  }
}
