/**
 * Guest consoles. A container's shell and a VM's serial port are text over
 * /plugin-ws/proxmox/console. A VM's screen is a VNC stream that remote
 * desktop draws.
 */

import { randomInt } from "node:crypto";
import { AsyncResource } from "node:async_hooks";
import { StringDecoder } from "node:string_decoder";
import type { Client, ClientChannel } from "ssh2";
import { WebSocket, type RawData } from "ws";
import type { PluginWebSocketConnection } from "../../plugins/sdk/backend.js";
import { execCommand } from "../../hosts/commands.js";
import { SourceError } from "../../hosts/sources/types.js";
import { asObject } from "../../utils/values.js";
import {
  parseWsMessage,
  toTerminalDimension,
} from "../shared/socket-messages.js";
import {
  recordSocketTerminal,
  setRecording,
  type TerminalRecorder,
} from "../session-recording/terminal.js";
import { runningConsoleService } from "../remote-desktop/console-service.js";
import type { FeatureContext } from "../types.js";
import {
  connectError,
  createPveshRunner,
  isGuestId,
  isSafeNodeName,
  listGuests,
  type Guest,
} from "./pvesh.js";
import { getErrorMessage } from "../../utils/error-message.js";

export type ConsoleKind = "screen" | "shell" | "serial";

const PING_MS = 30_000;
const TICKET_CHARS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** How the SSH user gets root on the node. */
export type Privilege = "root" | "sudo" | "sudo-password";

/** VNC cuts passwords to 8 characters, so the ticket has 8. */
export function newTicket(): string {
  return Array.from(
    { length: 8 },
    () => TICKET_CHARS[randomInt(TICKET_CHARS.length)],
  ).join("");
}

export function kindAllowed(
  guest: Pick<Guest, "type">,
  kind: ConsoleKind,
): boolean {
  return guest.type === "lxc" ? kind === "shell" : kind !== "shell";
}

/**
 * The command for the SSH exec. A guest on another node is reached with the
 * cluster's own root login between nodes. The VNC ticket and a sudo password
 * come in on stdin, never on the command line.
 */
export function consoleCommand(
  guest: Pick<Guest, "node" | "vmid">,
  kind: ConsoleKind,
  localNode: string,
  privilege: Privilege,
  size: { cols: number; rows: number },
): { command: string; pty: boolean } {
  if (!isSafeNodeName(guest.node) || !isGuestId(guest.vmid)) {
    throw new Error("Not a guest");
  }
  const screen = kind === "screen";
  let inner = screen
    ? `qm vncproxy ${guest.vmid}`
    : kind === "serial"
      ? `qm terminal ${guest.vmid}`
      : `pct enter ${guest.vmid}`;
  if (guest.node !== localNode) {
    inner = screen
      ? `ssh -e none -T -o BatchMode=yes -o SendEnv=LC_PVE_TICKET root@${guest.node} ${inner}`
      : `ssh -e none -tt -o BatchMode=yes root@${guest.node} ${inner}`;
  }
  const sudo =
    privilege === "root"
      ? ""
      : privilege === "sudo"
        ? "sudo -n "
        : "sudo -S -p '' ";
  if (screen) {
    // read takes the ticket line, then exec hands the rest of stdin to qm.
    const script = `read -r t; export LC_PVE_TICKET="$t"; exec ${inner}`;
    return { command: `${sudo}bash -c '${script}'`, pty: false };
  }
  if (privilege !== "sudo-password") {
    return { command: `${sudo}${inner}`, pty: true };
  }
  // sudo reads the password from stdin, so the pty comes from script.
  const cols = Math.max(20, Math.min(500, Math.floor(size.cols)));
  const rows = Math.max(5, Math.min(300, Math.floor(size.rows)));
  return {
    command: `${sudo}script -qfec 'stty rows ${rows} cols ${cols}; exec ${inner}' /dev/null`,
    pty: false,
  };
}

/** How this SSH user becomes root, and what the node is called. */
export async function probeNode(
  client: Client,
  sudoPassword: string | undefined,
): Promise<{ privilege: Privilege; node: string }> {
  const probe = await execCommand(
    client,
    'printf "%s %s " "$(id -u)" "$(hostname)"; sudo -n true 2>/dev/null && echo yes || echo no',
    15_000,
  );
  const [uid = "", node = "", sudo = ""] = probe.stdout.trim().split(/\s+/);
  if (uid === "0") return { privilege: "root", node };
  if (sudo === "yes") return { privilege: "sudo", node };
  if (sudoPassword) return { privilege: "sudo-password", node };
  throw new SourceError("features.proxmox.errors.needsRoot");
}

interface OpenGuest {
  guest: Guest;
  /** Runs the console. Every call is a new one. */
  exec: (size: { cols: number; rows: number }) => Promise<ClientChannel>;
  dispose: () => void;
}

/**
 * Connects to the node as the acting user and checks the guest. A console is
 * a login on the guest, so it needs edit access to the node's host.
 */
async function openGuest(
  ctx: FeatureContext,
  hostId: number,
  vmid: number,
  kind: ConsoleKind,
  ticket = "",
): Promise<OpenGuest> {
  if (!(await ctx.hosts.checkAccess(hostId, "edit")).hasAccess) {
    throw new SourceError("features.proxmox.errors.noAccess");
  }
  const host = await ctx.ssh.resolveHost(hostId);
  if (!host) throw new SourceError("features.proxmox.errors.noHost");
  const sudoPassword = (host.sudoPassword as string | undefined) || undefined;
  const { client, dispose } = await ctx.ssh
    .connect(host, {
      purpose: "proxmox-console",
      profile: "stream",
      timeoutMs: 65_000,
    })
    .catch((error) => {
      throw connectError(error);
    });
  try {
    const guests = await listGuests(createPveshRunner(client, sudoPassword));
    const guest = guests.find((entry) => entry.vmid === vmid);
    if (!guest || !kindAllowed(guest, kind)) {
      throw new SourceError("features.proxmox.errors.noGuest");
    }
    if (guest.status !== "running") {
      throw new SourceError("features.proxmox.errors.notRunning");
    }
    const { privilege, node } = await probeNode(client, sudoPassword);
    return {
      guest,
      dispose,
      exec: (size) =>
        new Promise((resolve, reject) => {
          const { command, pty } = consoleCommand(
            guest,
            kind,
            node,
            privilege,
            size,
          );
          client.exec(
            command,
            pty ? { pty: { term: "xterm-256color", ...size } } : {},
            (error, channel) => {
              if (error) return reject(error);
              if (privilege === "sudo-password") {
                channel.write(`${sudoPassword}\n`);
              }
              if (ticket) channel.write(`${ticket}\n`);
              resolve(channel);
            },
          );
        }),
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

/** A VM's screen, as a token remote desktop draws. */
export async function openScreen(
  ctx: FeatureContext,
  hostId: number,
  vmid: number,
): Promise<{ token: string; sessionId?: string }> {
  const displays = runningConsoleService();
  if (!displays) throw new SourceError("features.proxmox.errors.noScreen");
  const ticket = newTicket();
  const { guest, exec, dispose } = await openGuest(
    ctx,
    hostId,
    vmid,
    "screen",
    ticket,
  );
  let open = true;
  const close = () => {
    if (open) dispose();
    open = false;
  };
  try {
    return await displays.openStream({
      hostId,
      name: guest.name || String(guest.vmid),
      password: ticket,
      dial: async () => {
        const channel = await exec({ cols: 80, rows: 24 });
        // The viewer only sees a closed stream, so the reason goes in the log.
        channel.stderr.on("data", (chunk: Buffer) => {
          const reason = chunk.toString().trim().slice(0, 500);
          if (reason) ctx.log.warn(`Screen of guest ${vmid}: ${reason}`);
        });
        return channel;
      },
      dispose: close,
    });
  } catch (error) {
    close();
    throw error;
  }
}

/** Text consoles. The first message says which guest. */
export function registerConsole(ctx: FeatureContext): void {
  const live = new Set<() => void>();
  ctx.disposables.add(() => {
    for (const end of [...live]) end();
  });

  const onConnection = (connection: PluginWebSocketConnection) => {
    const ws = connection.socket as WebSocket;
    const userId = connection.userId;
    // Asked while the listeners below already take the first message.
    const allowed = userId
      ? ctx.rbac.hasFor(userId, "guests").catch(() => false)
      : Promise.resolve(false);

    let stream: ClientChannel | null = null;
    let recorder: TerminalRecorder | null = null;
    let dispose: (() => void) | null = null;
    let started = false;
    const send = (message: object) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
    };
    const ping = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }, PING_MS);
    const cleanup = () => {
      clearInterval(ping);
      live.delete(end);
      stream?.end();
      stream = null;
      void recorder?.end();
      recorder = null;
      dispose?.();
      dispose = null;
    };
    const end = () => {
      cleanup();
      ws.close();
    };
    live.add(end);

    const start = async (data: Record<string, unknown>) => {
      if (!(await allowed)) return;
      const { hostId, vmid, kind } = data;
      const size = {
        cols: toTerminalDimension(data.cols) || 80,
        rows: toTerminalDimension(data.rows) || 24,
      };
      try {
        if (
          !isGuestId(hostId) ||
          !isGuestId(vmid) ||
          (kind !== "shell" && kind !== "serial")
        ) {
          throw new SourceError("features.proxmox.errors.noGuest");
        }
        await ctx.asUser(userId, async () => {
          const opened = await openGuest(ctx, hostId, vmid, kind);
          dispose = opened.dispose;
          if (ws.readyState !== WebSocket.OPEN) return cleanup();
          recorder = await recordSocketTerminal(
            {
              hostId,
              target: opened.guest.name || String(vmid),
              userId,
              protocol: "proxmox",
              ...size,
            },
            send,
            end,
          );
          if (!recorder) return;
          if (ws.readyState !== WebSocket.OPEN) return cleanup();
          const channel = await opened.exec(size);
          if (ws.readyState !== WebSocket.OPEN) {
            channel.end();
            return cleanup();
          }
          stream = channel;
          await ctx.audit.record({
            action: "proxmox_console_connect",
            resourceType: "host",
            resourceId: String(hostId),
            resourceName: opened.guest.name || String(vmid),
            details: JSON.stringify({ vmid, kind }),
            success: true,
          });
          // A character can be split over two chunks.
          const decoder = new StringDecoder("utf8");
          const output = (text: string) => {
            recorder?.output(text);
            send({ type: "output", data: text });
          };
          channel.on("data", (chunk: Buffer) => output(decoder.write(chunk)));
          channel.stderr.on("data", (chunk: Buffer) =>
            output(chunk.toString()),
          );
          channel.on("error", end);
          channel.on("close", () => {
            send({ type: "disconnected" });
            end();
          });
          send({ type: "connected" });
        });
      } catch (error) {
        if (!(error instanceof SourceError)) {
          ctx.log.warn(`Proxmox console failed: ${getErrorMessage(error)}`);
        }
        send({
          type: "error",
          key:
            error instanceof SourceError
              ? error.key
              : "features.proxmox.errors.console",
        });
        end();
      }
    };

    ws.on(
      "message",
      AsyncResource.bind((raw: RawData) => {
        let message: { type: string; data: unknown };
        try {
          message = parseWsMessage(raw);
        } catch {
          return;
        }
        const { type, data } = message;
        if (type === "connect" && !started) {
          started = true;
          void start(asObject(data));
        } else if (type === "input" && typeof data === "string") {
          if (!stream) return;
          recorder?.input(data);
          stream.write(data);
        } else if (type === "resize") {
          const cols = toTerminalDimension(asObject(data).cols);
          const rows = toTerminalDimension(asObject(data).rows);
          if (cols && rows) {
            stream?.setWindow(rows, cols, rows, cols);
            recorder?.resize(cols, rows);
          }
        } else if (type === "set_recording") {
          void setRecording(recorder, asObject(data).on, send);
        }
      }),
    );
    ws.on("close", cleanup);
    ws.on("error", cleanup);
    void allowed.then((ok) => {
      if (!ok) ws.close(1008, "Not allowed");
    });
  };

  ctx.ws.route("/console", onConnection, { public: true, optionalAuth: true });
}
