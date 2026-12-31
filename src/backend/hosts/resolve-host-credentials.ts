import { getErrorMessage } from "../utils/error-message.js";
import { sshLogger } from "../logging/logger.js";
import { findUsableCredential } from "./usable-credential.js";
import {
  loginKind,
  pickResolvedPassword,
  pickResolvedUsername,
} from "./credential-username.js";
import { createCurrentSharedHostAuthOverrideRepository } from "../database/repositories/factory.js";
import { listHostProtocols } from "./protocol-auth/registry.js";
import {
  requiresPersonalHostAuthentication,
  resolveRecipientSharedHostAuthentication,
  type SharedSshLogins,
} from "../rbac/shared-host-auth-resolver.js";
import type {
  HostResolutionCredentialRecord,
  HostResolutionHostRecord,
} from "../database/repositories/host-resolution-repository.js";

/** What the host list reads for all its hosts at once. */
export interface StoredHostLogins {
  credentials: Map<number, HostResolutionCredentialRecord>;
  shared?: SharedSshLogins;
}

type Row = Record<string, unknown>;
type SharedLogin = Awaited<
  ReturnType<typeof resolveRecipientSharedHostAuthentication>
>;

/** What the picked login of a shared host changes on the row. */
function sharedLoginFields(host: Row, login: SharedLogin): Row | null {
  const ownerAuthShared = !!host.shareSshAuth;
  if (login.source === "personal-override") {
    const { credential, credentialId, folder } = login;
    return {
      ssh: folder
        ? {
            required: false,
            ownerAuthShared,
            folder,
            folderCredentialId: credentialId,
          }
        : { credentialId, required: false, ownerAuthShared },
      authType: loginKind(
        credential.key || credential.privateKey,
        credential.password,
        credential.authType,
      ),
      username: credential.username || host.username,
      password: credential.password,
      key: credential.privateKey || credential.key,
      keyPassword: credential.keyPassword,
      keyType: credential.keyType,
    };
  }
  if (login.source === "secretless") {
    return { ssh: { required: false, ownerAuthShared } };
  }
  if (login.source !== "owner-shared") return null;
  const ssh = { required: false, ownerAuthShared: true };
  if (login.authType === "agent") return { ssh, authType: "agent" };
  const { secret } = login;
  if (!secret) return null;
  return {
    ssh,
    authType: loginKind(secret.key, secret.password, secret.authType),
    username: pickResolvedUsername(
      host.username,
      secret.username,
      host.overrideCredentialUsername,
    ),
    password: secret.password,
    key: secret.key,
    keyPassword: secret.keyPassword,
    keyType: secret.keyType,
  };
}

/** A shared host as its recipient sees it, never with the owner's own login. */
async function forRecipient(
  host: Row,
  hostId: number,
  userId: string,
  stored?: StoredHostLogins,
): Promise<Row> {
  const authHost = host as unknown as HostResolutionHostRecord;
  // Owner auth for the remote desktop protocols is always snapshotted
  // for recipients; only their own override credential varies per user.
  const authOverrides: Row = {
    ssh: {
      required: requiresPersonalHostAuthentication(authHost, "ssh"),
      ownerAuthShared: !!host.shareSshAuth,
    },
  };
  const overrideCredentialIds = stored?.shared
    ? (stored.shared.overrides.get(hostId) ?? {})
    : await createCurrentSharedHostAuthOverrideRepository().listCredentialIds(
        hostId,
        userId,
      );
  // Whether a plugin protocol is on is its plugin's host setting; the
  // client only offers an override for one that is.
  for (const { id: protocol } of listHostProtocols()) {
    authOverrides[protocol] = {
      credentialId: overrideCredentialIds[protocol],
      required: false,
      ownerAuthShared: true,
    };
  }

  let login: Row | null = null;
  try {
    login = sharedLoginFields(
      host,
      await resolveRecipientSharedHostAuthentication(
        authHost,
        hostId,
        userId,
        "ssh",
        stored?.shared,
      ),
    );
  } catch {
    // A missing/deleted override or snapshot behaves like unavailable auth.
  }
  const { ssh = authOverrides.ssh, ...fields } = login ?? {};
  return {
    ...host,
    credentialId: null,
    password: null,
    key: null,
    keyPassword: null,
    keyType: null,
    ...fields,
    authOverrides: { ...authOverrides, ssh },
  };
}

/** A host with the login of the saved credential it points at. */
async function withCredential(
  host: Row,
  stored?: StoredHostLogins,
): Promise<Row> {
  const ownerId = (host.ownerId || host.userId) as string | undefined;
  if (!host.credentialId || !ownerId) return { ...host };
  const credentialId = host.credentialId as number;
  const credential = stored
    ? stored.credentials.get(credentialId)
    : await findUsableCredential(credentialId, ownerId);
  if (!credential) return { ...host };
  const username = pickResolvedUsername(
    host.username,
    credential.username,
    host.overrideCredentialUsername,
  );
  return {
    ...host,
    password: pickResolvedPassword(host.password, credential.password),
    key: credential.key,
    keyPassword: credential.keyPassword,
    keyType: credential.keyType,
    ...(username === undefined ? {} : { username }),
  };
}

/** A host with its credential's secrets filled in for the asking user. */
export async function resolveHostCredentials(
  host: Row,
  requestingUserId?: string,
  stored?: StoredHostLogins,
): Promise<Row> {
  try {
    const ownerId = (host.ownerId || host.userId) as string | undefined;
    const shared = requestingUserId && ownerId && requestingUserId !== ownerId;
    return shared && typeof host.id === "number"
      ? await forRecipient(host, host.id, requestingUserId, stored)
      : await withCredential(host, stored);
  } catch (error) {
    sshLogger.warn(
      `Failed to resolve credentials for host ${host.id}: ${getErrorMessage(error)}`,
    );
    return host;
  }
}
