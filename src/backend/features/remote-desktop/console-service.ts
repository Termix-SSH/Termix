import crypto from "crypto";
import type { Duplex } from "stream";
import { builtinSessionId } from "./engine/index.js";
import { listenForDisplay, LOOPBACK, openJumpTunnel } from "./jump-tunnel.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { RemoteSessions } from "./sessions.js";
import type { GuacamoleTokenService } from "./token-service.js";
import type { FeatureContext } from "../types.js";

interface ConsoleRequest {
  /** The SSH host the display is reached through. */
  hostId: number;
  /** The address as that host sees it, 127.0.0.1 by default. */
  address?: string;
  port: number;
  password?: string;
}

interface ConsoleDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  tokens: GuacamoleTokenService;
  sessions: RemoteSessions;
}

/** A display that is a stream instead of a port, like `qm vncproxy`. */
export interface StreamDisplay {
  /** The SSH host it is reached through. */
  hostId: number;
  /** For the audit log. */
  name: string;
  password: string;
  /** Called for every connection the engine makes. */
  dial: () => Promise<Duplex>;
  dispose: () => unknown;
}

interface ConsoleTicket {
  token: string;
  sessionId: string;
}

let running: {
  openStream: (display: StreamDisplay) => Promise<ConsoleTicket>;
} | null = null;

/** The running service, for other built-in features. */
export function runningConsoleService() {
  return running;
}

export function setRunningConsoleService(service: typeof running): void {
  running = service;
}

/**
 * remote-desktop.console v1: a VNC display that only an SSH host can reach,
 * such as a VM console bound to the hypervisor's loopback. The caller draws
 * it with the "remote-desktop.screen" component.
 */
export function createConsoleService(deps: ConsoleDeps) {
  const { ctx, log, tokens, sessions } = deps;

  const requireAccess = async (hostId: number): Promise<string> => {
    const userId = ctx.currentActor();
    if (!userId) throw new Error("Authentication required");
    if (!(await ctx.hosts.checkAccess(hostId, "connect")).hasAccess) {
      throw new Error("Host not found");
    }
    return userId;
  };

  const mint = async (
    userId: string,
    display: { hostId: number; name: string; password: string },
    listen: (connectId: string) => Promise<{ port: number; close: () => void }>,
  ): Promise<ConsoleTicket> => {
    const { hostId } = display;
    const host = await ctx.hosts.get(hostId);
    const termixConnectId = crypto.randomUUID();
    const tunnel = await listen(termixConnectId);
    sessions.park(termixConnectId, [tunnel.close]);
    const token = tokens.createVncToken(
      LOOPBACK,
      undefined,
      display.password,
      { port: tunnel.port },
      {
        termixConnectId,
        hostId,
        hostName: host?.name || host?.ip || `#${hostId}`,
        ownerUserId: userId,
        protocol: "vnc",
        tabInstanceId: null,
      },
    );
    await ctx.audit.record({
      action: "vnc_console_connect",
      resourceType: "host",
      resourceId: String(hostId),
      resourceName: display.name,
      success: true,
    });
    return {
      token,
      sessionId: builtinSessionId(termixConnectId),
    };
  };

  return {
    async open(request: ConsoleRequest): Promise<ConsoleTicket> {
      const { hostId, port } = request;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Invalid display port");
      }
      const userId = await requireAccess(hostId);
      const address = request.address || "127.0.0.1";
      return mint(
        userId,
        {
          hostId,
          name: `${address}:${port}`,
          password: request.password ?? "",
        },
        (connectId) =>
          openJumpTunnel(ctx, log, {
            jumpHosts: [{ hostId }],
            targetHost: address,
            targetPort: port,
            connectId,
          }),
      );
    },

    /** Not part of the plugin service: a plugin cannot hand over a stream. */
    async openStream(display: StreamDisplay): Promise<ConsoleTicket> {
      const userId = await requireAccess(display.hostId);
      return mint(userId, display, () =>
        listenForDisplay({
          dial: display.dial,
          dispose: display.dispose,
        }),
      );
    },
  };
}
