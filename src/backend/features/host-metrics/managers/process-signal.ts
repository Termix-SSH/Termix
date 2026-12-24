import { execCommand } from "../../../hosts/commands.js";
import {
  errLine,
  posixScript,
  scriptError,
  shellQuote,
  toBase64,
} from "../../../hosts/scripts/index.js";
import type { Router } from "express";
import { ManagerInputError, managerHandler } from "./route-helpers.js";
import type { ManagerRoutesDeps } from "./types.js";

/** Signals the Processes card can send, as `kill -<name>` takes them. */
export const PROCESS_SIGNALS = [
  "TERM",
  "KILL",
  "HUP",
  "INT",
  "STOP",
  "CONT",
] as const;
type ProcessSignal = (typeof PROCESS_SIGNALS)[number];

const MAX_PID = 4_194_304;

interface SignalRequest {
  pid: number;
  signal: ProcessSignal;
  /** The process name the user saw, so a reused pid is never hit. */
  name: string;
}

export function readSignalRequest(body: unknown): SignalRequest {
  const input = (body ?? {}) as Record<string, unknown>;
  const pid = Number(input.pid);
  if (!Number.isInteger(pid) || pid < 2 || pid > MAX_PID) {
    throw new ManagerInputError("A valid process id is required");
  }
  const signal = String(input.signal ?? "");
  if (!(PROCESS_SIGNALS as readonly string[]).includes(signal)) {
    throw new ManagerInputError("The signal is not allowed");
  }
  const name = typeof input.name === "string" ? input.name : "";
  if (!name || name.length > 64 || /[\0\r\n]/.test(name)) {
    throw new ManagerInputError("The process name is required");
  }
  return { pid, signal: signal as ProcessSignal, name };
}

/**
 * Sends the signal as the login user, only while the pid still runs the
 * process the user picked: its short name, or its command line as ps shows
 * it (cut at 50 characters). The name travels as base64.
 */
export function signalScript({ pid, signal, name }: SignalRequest): string {
  return `pid=${pid}
want=$(printf '%s' ${shellQuote(toBase64(name))} | base64 -d)
gone() { ${errLine("That process is gone")}; exit 1; }
if [ -r /proc/self/comm ]; then
 [ -d /proc/$pid ] || gone
 comm=$(cat /proc/$pid/comm 2>/dev/null)
 args=$(tr '\\0' ' ' < /proc/$pid/cmdline 2>/dev/null)
else
 # macOS and FreeBSD have no /proc.
 comm=$(ps -p $pid -o comm= 2>/dev/null)
 [ -n "$comm" ] || gone
 args=$(ps -ww -p $pid -o command= 2>/dev/null)
fi
args=\${args% }
short=$(printf '%s' "$args" | cut -c1-50)
[ "$comm" = "$want" ] || [ "$args" = "$want" ] || [ "$short" = "$want" ] || { ${errLine("That process id now belongs to another process")}; exit 1; }
out=$(kill -${signal} "$pid" 2>&1) || { ${errLine("The host refused the signal")}; printf '%s\\n' "$out" >&2; exit 1; }
echo "sent"
`;
}

export function registerProcessSignalRoutes(
  app: Router,
  deps: ManagerRoutesDeps,
): void {
  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/managers/process-signal/{id}:
   *   post:
   *     summary: Send a signal to a process on the host
   *     description: Runs kill as the host's login user. Needs edit access to the host.
   *     tags: [Host Metrics]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [pid, signal, name]
   *             properties:
   *               pid: { type: integer }
   *               signal: { type: string, enum: [TERM, KILL, HUP, INT, STOP, CONT] }
   *               name: { type: string, description: The process name the user saw. }
   *     responses:
   *       200: { description: Whether the signal was sent, and why not. }
   *       400: { description: Invalid input. }
   *       403: { description: No edit access to the host. }
   *       500: { description: The host could not be reached. }
   */
  app.post(
    "/host-metrics/managers/process-signal/:id",
    deps.validateHostId,
    managerHandler(
      deps,
      "edit",
      "process_signal",
      async (client, _host, req) => {
        const request = readSignalRequest(req.body);
        // Plain sh, which FreeBSD has and bash it often does not.
        const { command, stdin } = posixScript(signalScript(request));
        const result = await execCommand(client, command, 15_000, stdin);
        if (result.code === 0) return { ok: true };
        return {
          ok: false,
          error: scriptError(result.stdout) || "The host refused the signal",
          detail: result.stderr.trim().slice(0, 300),
        };
      },
    ),
  );
}
