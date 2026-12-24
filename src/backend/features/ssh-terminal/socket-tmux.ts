import { asObject, asString } from "../../utils/values.js";

import { readTmuxSessionRef, type TmuxSessionRef } from "./tmux-attach-plan.js";
import type { TmuxSessionsV1 } from "./services.js";
import { tmuxScrollScript } from "./tmux-scroll.js";
import {
  TMUX_CAPTURE_MAX_BYTES,
  tidyCapture,
  tmuxCaptureScript,
} from "./tmux-capture.js";

import { tmuxHandle } from "./tmux-handle.js";
import type { TerminalConnection } from "./terminal-connection.js";

/**
 * tmux's creation time for a session just made, so the tab can find it again
 * after a rename. Undefined when it cannot be read.
 */
export async function tmuxCreatedAt(
  tmux: TmuxSessionsV1,
  client: unknown,
  name: string,
): Promise<number | undefined> {
  try {
    const { sessions } = await tmux.detect(client);
    return sessions.find((s) => s.name === name)?.created;
  } catch {
    return undefined;
  }
}

/**
 * The tmux session a server session shows. Sent when a tab reattaches to it,
 * so a restored tab knows which tmux session to attach again if it ever has to
 * log in anew.
 */
export function tmuxSessionOf(session: {
  tmuxSessionName: string | null;
  tmuxSessionCreated?: number | null;
}): TmuxSessionRef | null {
  if (!session.tmuxSessionName) return null;
  return {
    name: session.tmuxSessionName,
    created: session.tmuxSessionCreated ?? undefined,
  };
}

export async function onTmuxAttach(c: TerminalConnection, data: unknown) {
  const tmuxData = data as {
    sessionName: string;
    created?: unknown;
  };
  const session = c.currentSessionId
    ? c.sessionManager.getSession(c.currentSessionId)
    : null;
  const tmux = session?.sshStream ? await c.deps.getTmux() : null;
  if (session?.sshStream && tmux) {
    const shell = tmuxHandle(session.sshConn, session.sshStream);
    const existingName = tmuxData.sessionName || undefined;
    const tmuxHostId = session.serverHostId ?? session.hostId;
    if (existingName) {
      void tmux
        .attachOrCreate(shell, existingName, undefined, tmuxHostId)
        .catch(() => {});
      session.tmuxSessionName = existingName;
      session.tmuxSessionCreated =
        readTmuxSessionRef({
          name: existingName,
          created: tmuxData.created,
        })?.created ?? null;
      c.sshLogger.info("User selected tmux session to attach", {
        operation: "tmux_user_attach",
        sessionName: existingName,
        hostId: session.hostId,
      });
      c.ws.send(
        JSON.stringify({
          type: "tmux_session_attached",
          sessionName: existingName,
          created: session.tmuxSessionCreated ?? undefined,
        }),
      );
    } else {
      const newName = `termix-${session.hostId}-${Date.now().toString(36).slice(-4)}`;
      void tmux
        .attachOrCreate(shell, undefined, newName, tmuxHostId)
        .catch(() => {});
      const sshConn = session.sshConn;
      if (sshConn) {
        (async () => {
          const confirmed = await tmux.waitForSession(
            tmuxHandle(sshConn),
            newName,
          );
          session.tmuxSessionName = confirmed;
          session.tmuxSessionCreated =
            (await tmuxCreatedAt(tmux, tmuxHandle(sshConn), confirmed)) ?? null;
          c.sshLogger.info("User requested new tmux session", {
            operation: "tmux_user_create",
            sessionName: confirmed,
            hostId: session.hostId,
          });
          c.ws.send(
            JSON.stringify({
              type: "tmux_session_created",
              sessionName: confirmed,
              created: session.tmuxSessionCreated ?? undefined,
            }),
          );
        })();
      }
    }
  }
}

export function onTmuxDetach(c: TerminalConnection) {
  const session = c.currentSessionId
    ? c.sessionManager.getSession(c.currentSessionId)
    : null;
  if (session?.sshConn && session.tmuxSessionName) {
    const tmuxName = session.tmuxSessionName;
    session.sshStream?.write("\x02d");
    session.tmuxSessionName = null;
    session.tmuxSessionCreated = null;
    c.sshLogger.info("User detached from tmux session", {
      operation: "tmux_user_detach",
      sessionName: tmuxName,
      hostId: session.hostId,
    });
    c.ws.send(
      JSON.stringify({
        type: "tmux_detached",
        sessionName: tmuxName,
      }),
    );
  }
}

export function onTmuxScroll(c: TerminalConnection, data: unknown) {
  const scroll = asObject(data);
  const session = c.currentSessionId
    ? c.sessionManager.getSession(c.currentSessionId)
    : null;
  const name = asString(scroll.sessionName) || session?.tmuxSessionName;
  const direction = scroll.direction === "down" ? "down" : "up";
  const conn = session?.sshConn ?? c.sshConn;
  if (!conn || !name || name === "(active)") return;
  conn.exec("sh -s", (err, execStream) => {
    if (err) return;
    execStream.on("data", () => {});
    execStream.stderr.on("data", () => {});
    execStream.end(tmuxScrollScript(name, direction, Number(scroll.lines)));
  });
}

export function onTmuxCapture(c: TerminalConnection, data: unknown) {
  const request = asObject(data);
  const requestId = Number(request.requestId) || 0;
  const session = c.currentSessionId
    ? c.sessionManager.getSession(c.currentSessionId)
    : null;
  const conn = session?.sshConn ?? c.sshConn;
  const reply = (text: string | null) => {
    if (c.ws.readyState === c.ws.OPEN)
      c.ws.send(JSON.stringify({ type: "tmux_capture", requestId, text }));
  };
  if (!conn) {
    reply(null);
    return;
  }
  conn.exec("sh -s", (err, execStream) => {
    if (err) return reply(null);
    const chunks: Buffer[] = [];
    let size = 0;
    execStream.on("data", (chunk: Buffer) => {
      if (size >= TMUX_CAPTURE_MAX_BYTES) return;
      chunks.push(chunk);
      size += chunk.length;
    });
    execStream.stderr.on("data", () => {});
    execStream.on("close", () => {
      const text = tidyCapture(
        Buffer.concat(chunks)
          .subarray(0, TMUX_CAPTURE_MAX_BYTES)
          .toString("utf8"),
      );
      reply(text || null);
    });
    execStream.end(
      tmuxCaptureScript(
        asString(request.sessionName) || session?.tmuxSessionName,
      ),
    );
  });
}
