import {
  canRevealCredential,
  findUsableCredential,
} from "./usable-credential.js";
import { pickResolvedPassword } from "./credential-username.js";

/** A host that exists only for this connection, never saved. */
export async function quickConnectHost(
  userId: string,
  body: Record<string, unknown>,
): Promise<
  { host: Record<string, unknown> } | { status: number; error: string }
> {
  const {
    ip,
    port,
    username,
    authType,
    password,
    key,
    keyPassword,
    keyType,
    credentialId,
    overrideCredentialUsername,
  } = body;
  let resolvedPassword = password;
  let resolvedKey = key;
  let resolvedKeyPassword = keyPassword;
  let resolvedKeyType = keyType;
  let resolvedAuthType = authType;
  let resolvedUsername = username;
  let certPublicKey: string | null = null;

  if (authType === "credential" && credentialId) {
    const cred = await findUsableCredential(Number(credentialId), userId);

    if (!cred) {
      return { status: 404, error: "Credential not found" };
    }

    // A use grant lets the server connect with it, never shows it.
    if (!(await canRevealCredential(Number(credentialId), userId))) {
      return {
        host: {
          id: -Date.now(),
          userId,
          name: `${overrideCredentialUsername ? username : cred.username}@${ip}:${port}`,
          ip,
          port: Number(port),
          username: overrideCredentialUsername ? username : cred.username,
          folder: "",
          tags: [],
          pin: false,
          authType: "credential",
          credentialId: Number(credentialId),
          overrideCredentialUsername: !!overrideCredentialUsername,
          jumpHosts: [],
          statusCheckEnabled: true,
          statusCheckInterval: null,
          notes: "",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      };
    }

    resolvedPassword = pickResolvedPassword(password, cred.password) as
      string | undefined;
    resolvedKey = cred.privateKey as string | undefined;
    resolvedKeyPassword = cred.keyPassword as string | undefined;
    resolvedKeyType = cred.keyType as string | undefined;
    resolvedAuthType = cred.authType as string | undefined;
    certPublicKey = cred.certPublicKey ?? null;

    if (!overrideCredentialUsername) {
      resolvedUsername = cred.username as string;
    }
  }

  const tempHost: Record<string, unknown> = {
    id: -Date.now(),
    userId: userId,
    name: `${resolvedUsername}@${ip}:${port}`,
    ip,
    port: Number(port),
    username: resolvedUsername,
    folder: "",
    tags: [],
    pin: false,
    authType: resolvedAuthType || authType,
    password: resolvedPassword,
    key: resolvedKey,
    keyPassword: resolvedKeyPassword,
    keyType: resolvedKeyType,
    certPublicKey,
    jumpHosts: [],
    statusCheckEnabled: true,
    statusCheckInterval: null,
    notes: "",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return { host: tempHost };
}
