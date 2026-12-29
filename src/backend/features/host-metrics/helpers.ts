import { randomBytes } from "node:crypto";
import type { FeatureSsh } from "../ssh.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

/** A host as ctx.ssh.resolveHost returns it, with the fields polling reads. */
export type MetricsHost = SshConnectHost & {
  userId: string;
  name?: string | null;
  connectionType?: string | null;
  enableSsh?: boolean | null;
  password?: string | null;
  sudoPassword?: string | null;
  enableDocker?: boolean | null;
  jumpHosts?: Array<{ hostId: number }> | null;
};

/**
 * Metrics run over SSH. The login has to work unattended, unless the person
 * already opened a session from the tab that polling can reuse.
 */
export async function supportsMetrics(
  host: Pick<
    MetricsHost,
    "connectionType" | "enableSsh" | "authType" | "password"
  >,
  ssh: Pick<FeatureSsh, "supportsBackground">,
  hasSession: () => boolean = () => false,
): Promise<boolean> {
  const connectionType = host.connectionType || "ssh";
  if (connectionType !== "ssh" && host.enableSsh !== true) return false;
  // With no password saved only a person can sign in, so polling would fail.
  if (host.authType === "password" && !host.password) return hasSession();
  return (
    (await ssh.supportsBackground(host.authType || "none")) || hasSession()
  );
}

/** How manager routes and scheduled health checks reach a host. */
export const MANAGER_CONNECTION = {
  pool: "stats",
  purpose: "metrics",
  overrides: { readyTimeout: 60000 },
} as const;

export function sudoPasswordOf(host: MetricsHost): string | undefined {
  return host.sudoPassword || undefined;
}

export type ConnectionLogType = "info" | "success" | "warning" | "error";

export interface ConnectionLog {
  type: ConnectionLogType;
  stage: string;
  message: string;
  details?: Record<string, unknown>;
}

/** The entry shape the connection log panel reads. */
export function connectionLog(
  type: ConnectionLogType,
  stage: string,
  message: string,
  details?: Record<string, unknown>,
): ConnectionLog {
  return { type, stage, message, ...(details ? { details } : {}) };
}

export function newSessionId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomBytes(9).toString("hex")}`;
}
