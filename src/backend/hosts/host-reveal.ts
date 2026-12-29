import { PermissionManager } from "../rbac/permission-manager.js";
import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { resolveHostCredentials } from "./resolve-host-credentials.js";
import { canRevealCredential } from "./usable-credential.js";
import { transformHostResponse } from "./host-normalizers.js";
import { listProtocolLogins } from "./protocol-auth/protocol-auth.js";

const permissionManager = PermissionManager.getInstance();

type RevealError = { status: number; error: string };

/** The login a desktop needs to reach a shared host from its own network. */
export async function sharedHostConnectionAuth(
  userId: string,
  hostId: number,
): Promise<
  RevealError | { name: string | null; auth: Record<string, unknown> }
> {
  const access = await permissionManager.canAccessHost(
    userId,
    hostId,
    "connect",
  );
  if (!access.hasAccess || !access.isShared) {
    return { status: 404, error: "Shared host not found" };
  }
  // Connect and view recipients connect through the server only.
  if (
    access.permissionLevel !== "edit" &&
    access.permissionLevel !== "manage"
  ) {
    return {
      status: 403,
      error: "This host is shared for connecting through the server only",
    };
  }

  const repository = createCurrentHostResolutionRepository();
  const ownerId = await repository.findHostOwnerId(hostId);
  const host = ownerId ? await repository.findHostById(hostId, ownerId) : null;
  if (!host) {
    return { status: 404, error: "Shared host not found" };
  }

  const resolved = await resolveHostCredentials(
    {
      ...transformHostResponse(host),
      isShared: true,
      permissionLevel: access.permissionLevel,
    },
    userId,
  );

  return {
    name: host.name,
    auth: {
      username: resolved.username,
      authType: resolved.authType,
      password: resolved.password || null,
      key: resolved.key || null,
      keyPassword: resolved.keyPassword || null,
      keyType: resolved.keyType || null,
    },
  };
}

/** One saved secret of an owned host, for the copy buttons. */
export async function revealHostSecret(
  userId: string,
  hostId: number,
  field: string,
  protocolId: string | undefined,
): Promise<RevealError | { value: unknown; name: string | null }> {
  const host =
    await createCurrentHostResolutionRepository().findHostByIdForUser(
      hostId,
      userId,
    );

  if (!host) {
    return { status: 404, error: "Host not found" };
  }

  if (protocolId) {
    const login = (await listProtocolLogins(hostId, userId)).find(
      (entry) => entry.protocol === protocolId,
    );
    if (!login?.password) {
      return { status: 404, error: "No password set" };
    }
    return { value: login.password, name: host.name };
  }

  const revealable =
    !host.credentialId ||
    (await canRevealCredential(Number(host.credentialId), userId));
  const resolved: Record<string, unknown> = revealable
    ? (await resolveHostCredentials(host, userId)) || host
    : host;
  const value = resolved[field];

  if (!value) {
    return { status: 404, error: "No password set" };
  }

  return { value, name: host.name };
}
