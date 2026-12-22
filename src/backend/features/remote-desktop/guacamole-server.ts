import { createRequire } from "node:module";
import type GuacamoleLite from "guacamole-lite";
import type { IncomingMessage } from "http";
import type { Duplex } from "stream";
import {
  SHARE_ID_SETTING,
  type GuacamoleRecordingMetadata,
  type GuacamoleToken,
  type GuacamoleTokenService,
  type TermixGuacMeta,
} from "./token-service.js";
import { DISPLAY_MAX_PAYLOAD, Status } from "./engine/protocol.js";
import type { GuacdOptions } from "./guacd-config.js";
import type { GuacdRecordings } from "./guacd-recordings.js";
import { guardGuacdSocket } from "./guacd-input.js";
import type { RemoteSessions } from "./sessions.js";
import { errorMessage, type RemoteDesktopLogger } from "./log.js";

type ClientConnection = {
  guacamoleConnectionId?: string;
  connectionSettings?: {
    connection?: { type?: string; join?: string; readOnly?: boolean };
    recording?: GuacamoleRecordingMetadata;
    termixMeta?: TermixGuacMeta;
  };
  close?: () => void;
  sendErrorToClient?: (message: string, code: string) => void;
};

const clientOptions = (
  tokens: GuacamoleTokenService,
  log: RemoteDesktopLogger,
) => ({
  crypt: {
    cypher: "AES-256-CBC",
    key: tokens.getEncryptionKey(),
  },
  log: {
    level: "ERRORS",
    stdLog: (...args: unknown[]) => log.info(args.join(" ")),
    errorLog: (...args: unknown[]) => log.error(args.join(" ")),
  },
  allowedUnencryptedConnectionSettings: {
    rdp: ["width", "height", "dpi"],
    vnc: ["width", "height"],
    telnet: ["width", "height"],
  },
  connectionDefaultSettings: {
    rdp: {
      security: "any",
      "ignore-cert": true,
      "enable-wallpaper": false,
      "enable-font-smoothing": true,
      "enable-desktop-composition": false,
      "disable-audio": false,
      "enable-drive": false,
      "resize-method": "display-update",
      width: 1280,
      height: 720,
      dpi: 96,
      audio: ["audio/L16"],
    },
    vnc: {
      "swap-red-blue": false,
      cursor: "remote",
      width: 1280,
      height: 720,
      // macOS Screen Sharing negotiates its VNC security type over several
      // round trips (RFB type 30 -> 33/36/2/35) and can fail the first
      // attempt; retrying lets guacd's VNC client re-establish instead of
      // guacd giving up immediately.
      autoretry: 2,
    },
    telnet: {
      "terminal-type": "xterm-256color",
    },
  },
});

interface GuacamoleServerDeps {
  log: RemoteDesktopLogger;
  tokens: GuacamoleTokenService;
  sessions: RemoteSessions;
  guacd: () => GuacdOptions;
  recordings: GuacdRecordings;
  /** Called when a primary session opens; returns what to release on close. */
  onOpen?: (hostId: number) => () => void;
}

interface GuacamoleServer {
  /** Takes an upgrade whose token the display gateway already accepted. */
  handleUpgrade: (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    token: GuacamoleToken,
  ) => void;
  /** Rebuilds the server so a changed guacd address takes effect. */
  restart: () => void;
  /** Closes a session and everyone watching it. */
  endSession: (guacamoleConnectionId: string) => boolean;
  /** Closes the viewers that joined a session through one share. */
  disconnectShare: (guacamoleConnectionId: string, shareId: string) => number;
  close: () => void;
}

/**
 * guacamole-lite in noServer mode: core owns the listening socket and hands
 * upgrades from /plugin-ws/remote-desktop/display to its WebSocketServer.
 */
export function createGuacamoleServer(
  deps: GuacamoleServerDeps,
): GuacamoleServer {
  const { log, sessions } = deps;
  let server: GuacamoleLite | null = null;

  const build = (): GuacamoleLite => {
    // guacamole-lite fills in port 8080 unless it sees a server key, and ws
    // refuses a port next to noServer, so the port is cleared explicitly.
    const Guacamole = createRequire(import.meta.url)(
      "guacamole-lite",
    ) as typeof GuacamoleLite;
    const guacamole = new Guacamole(
      { noServer: true, port: undefined, maxPayload: DISPLAY_MAX_PAYLOAD },
      deps.guacd(),
      clientOptions(deps.tokens, log),
    );
    // It also installs its own SIGTERM and SIGINT handlers. Core decides
    // when the process stops and closes this through deactivate instead.
    const handlers = guacamole as unknown as {
      sigTermHandler?: () => void;
      sigIntHandler?: () => void;
    };
    if (handlers.sigTermHandler) {
      process.off("SIGTERM", handlers.sigTermHandler);
    }
    if (handlers.sigIntHandler) {
      process.off("SIGINT", handlers.sigIntHandler);
    }

    guacamole.on("open", (connection: ClientConnection) => {
      const recording = connection.connectionSettings?.recording;
      if (recording) {
        void deps.recordings.begin(recording, (message) => {
          connection.sendErrorToClient?.(
            message,
            String(Status.CLIENT_FORBIDDEN),
          );
          connection.close?.();
        });
      }
      const meta = connection.connectionSettings?.termixMeta;
      const guacamoleConnectionId = connection.guacamoleConnectionId;
      const isJoin = !!connection.connectionSettings?.connection?.join;
      if (isJoin || !meta || !guacamoleConnectionId) return;
      const release = deps.onOpen?.(meta.hostId);
      sessions.opened(meta, guacamoleConnectionId, release ? [release] : []);
    });

    guacamole.on("close", (connection: ClientConnection) => {
      const meta = connection.connectionSettings?.termixMeta;
      const isJoin = !!connection.connectionSettings?.connection?.join;
      if (!isJoin && meta) sessions.closed(meta.termixConnectId);
      const recording = connection.connectionSettings?.recording;
      if (!recording) return;
      deps.recordings.finish(recording).catch((error) => {
        log.error("Failed to save a Guacamole recording", {
          operation: "guac_recording_persist_error",
          error: errorMessage(error),
        });
      });
    });

    guacamole.on("error", (connection: ClientConnection, error: Error) => {
      log.error("Guacamole connection error", {
        operation: "guac_connection_error",
        type: connection.connectionSettings?.connection?.type,
        error: errorMessage(error),
      });
    });

    return guacamole;
  };

  const closeServer = () => {
    if (!server) return;
    try {
      server.close();
    } catch (error) {
      log.error("Error closing the Guacamole server", {
        error: errorMessage(error),
      });
    }
    server = null;
  };

  return {
    handleUpgrade(request, socket, head, token) {
      server ??= build();
      // The display gateway already checked and spent the token.
      const wss = (
        server as unknown as {
          webSocketServer?: {
            handleUpgrade: (
              request: IncomingMessage,
              socket: Duplex,
              head: Buffer,
              done: (ws: unknown) => void,
            ) => void;
            emit: (event: string, ...args: unknown[]) => void;
          };
        } | null
      )?.webSocketServer;
      if (!wss) {
        socket.destroy();
        return;
      }
      const join = token.connection.join;
      const readOnly = !!join && token.connection.readOnly !== false;
      wss.handleUpgrade(request, socket, head, (ws) => {
        guardGuacdSocket(
          ws as Parameters<typeof guardGuacdSocket>[0],
          readOnly,
        );
        wss.emit("connection", ws, request);
      });
    },

    restart() {
      if (!server) return;
      closeServer();
    },

    endSession(guacamoleConnectionId) {
      const active = (
        server as unknown as {
          activeConnections?: Map<unknown, ClientConnection>;
        } | null
      )?.activeConnections;
      if (!active) return false;
      let closed = false;
      for (const connection of [...active.values()]) {
        const join = connection.connectionSettings?.connection?.join;
        if (
          connection.guacamoleConnectionId === guacamoleConnectionId ||
          join === guacamoleConnectionId
        ) {
          connection.close?.();
          closed = true;
        }
      }
      return closed;
    },

    disconnectShare(guacamoleConnectionId, shareId) {
      const active = (
        server as unknown as {
          activeConnections?: Map<unknown, ClientConnection>;
        } | null
      )?.activeConnections;
      let count = 0;
      for (const connection of [...(active?.values() ?? [])]) {
        const settings = connection.connectionSettings?.connection as
          Record<string, unknown> | undefined;
        if (
          settings?.join === guacamoleConnectionId &&
          settings[SHARE_ID_SETTING] === shareId
        ) {
          connection.close?.();
          count++;
        }
      }
      return count;
    },

    close: closeServer,
  };
}
