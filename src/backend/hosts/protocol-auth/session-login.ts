/**
 * The plaintext login for a remote desktop session: a program core does not
 * run (guacd, the display gateway) needs it. The logins live with the host,
 * and core's sharing model decides which one a shared recipient may use.
 */

import type { PluginCredentials } from "../../plugins/sdk/backend.js";
import type { AuditCall } from "../../plugins/audit-calls.js";
import { getActor } from "../../plugins/actor.js";
import { findHostProtocol } from "./registry.js";

type SessionLogin = Awaited<
  ReturnType<PluginCredentials["resolveHostProtocol"]>
>;

export function parseJumpHosts(value: unknown): Array<{ hostId: number }> {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((hop) => Number((hop as { hostId?: unknown })?.hostId))
    .filter((id) => Number.isInteger(id) && id > 0)
    .map((hostId) => ({ hostId }));
}

/** Null when the host is gone or the actor has no connect access. */
export async function resolveSessionLogin(
  owner: { id: string; audit: AuditCall },
  hostId: number,
  protocol: string,
): Promise<SessionLogin> {
  const record = (errorMessage?: string) =>
    owner.audit(
      "credentials_read",
      `${protocol} credentials for host ${hostId}`,
      { success: !errorMessage, errorMessage },
    );

  // Someone else that declared the same protocol id first owns it.
  const declared = findHostProtocol(protocol);
  if (declared?.pluginId !== owner.id) {
    const message = `Plugin ${owner.id} does not declare protocol "${String(protocol)}" in contributes.protocols`;
    await record(message);
    throw new Error(message);
  }

  const userId = getActor();
  if (!userId) {
    throw new Error(
      "ctx.credentials needs an acting user: call it inside a request or ctx.asUser",
    );
  }

  // Same connect policy as SSH: a remote desktop login is a session.
  const { assertConnectAllowed } = await import("../connect-policy.js");
  try {
    await assertConnectAllowed({
      userId,
      hostId,
      protocol: String(protocol),
      purpose: "desktop-login",
      profile: "desktop",
      interactive: true,
      origin: owner.id,
    });
  } catch (error) {
    await record(error instanceof Error ? error.message : String(error));
    throw error;
  }

  const { createCurrentHostResolutionRepository } =
    await import("../../database/repositories/factory.js");
  const repository = createCurrentHostResolutionRepository();
  // Shared hosts carry fields encrypted under the owner's key.
  const ownerId = await repository.findHostOwnerId(hostId);
  const host = ownerId
    ? ((await repository.findHostById(hostId, ownerId)) as Record<
        string,
        unknown
      > | null)
    : null;
  if (!host) {
    await record("Host not found");
    return null;
  }

  const shared = host.userId !== userId;
  if (shared) {
    const { PermissionManager } =
      await import("../../utils/permission-manager.js");
    const access = await PermissionManager.getInstance().canAccessHost(
      userId,
      hostId,
      "connect",
    );
    if (!access.hasAccess) {
      await record("No connect access");
      return null;
    }
  }

  const { resolveOwnerProtocolLogin, resolveRecipientProtocolLogin } =
    await import("./protocol-auth.js");
  const auth = shared
    ? await resolveRecipientProtocolLogin(host, userId, declared)
    : await resolveOwnerProtocolLogin(host, declared);

  await record();
  return {
    host: {
      id: hostId,
      name: (host.name as string | null) ?? null,
      ip: typeof host.ip === "string" ? host.ip : "",
      port: Number(host.port) || 0,
      ownerUserId: host.userId as string,
      jumpHosts: parseJumpHosts(host.jumpHosts),
    },
    shared,
    auth,
  };
}

/**
 * The username and password of a saved credential. Same rule as a saved
 * host's login: the actor's own credential, or one shared with them.
 */
export async function resolveCredentialLogin(
  owner: { id: string; audit: AuditCall },
  credentialId: number,
): Promise<{ username: string; password: string } | null> {
  const details = `login of credential ${credentialId}`;
  try {
    const userId = getActor();
    if (!userId) {
      throw new Error(
        "ctx.credentials needs an acting user: call it inside a request or ctx.asUser",
      );
    }
    if (!Number.isInteger(credentialId) || credentialId <= 0) {
      throw new Error("A credential id is required");
    }
    const { findUsableCredential } = await import("../usable-credential.js");
    const credential = (await findUsableCredential(
      credentialId,
      userId,
    )) as unknown as Record<string, unknown> | null;
    await owner.audit("credentials_read", details, { success: !!credential });
    if (!credential) return null;
    const { username, password } = credential;
    return {
      username: typeof username === "string" ? username : "",
      password: typeof password === "string" ? password : "",
    };
  } catch (error) {
    await owner.audit("credentials_read", details, {
      success: false,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
