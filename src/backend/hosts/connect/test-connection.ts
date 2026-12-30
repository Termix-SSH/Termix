import {
  connectHost,
  resolveConnectHost,
  SshConnectError,
} from "./connect-host.js";
import type { SshConnectHost } from "./types.js";
import { parseSshOptions } from "../ssh-options.js";
import { resolveHostCredentials } from "../resolve-host-credentials.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** Why a test connection failed, in words the form can show. */
export type TestFailure =
  | "auth"
  | "refused"
  | "timeout"
  | "dns"
  | "unreachable"
  | "host-key"
  | "host-key-type"
  | "new-key"
  | "jump-host"
  | "proxy"
  | "no-secret"
  | "other";

export type TestResult = { ok: true } | { ok: false; reason: TestFailure };

/** Thrown when the user may not test the host. The route answers 404. */
export class TestHostNotFoundError extends Error {}

const TEST_TIMEOUT_MS = 15000;

function isJumpHostError(error: Error): boolean {
  return (
    error.name === "JumpHostChainError" ||
    /^failed to (?:connect|forward) through jump host/i.test(error.message)
  );
}

/** Turns a connect error into a reason, never passing its text on. */
export function classifyTestError(error: unknown): TestFailure {
  const code = String((error as { code?: unknown })?.code ?? "");
  const message = getErrorMessage(error);
  if (error instanceof SshConnectError) {
    // Nothing was tried. A person gets asked when connecting.
    const { outcome } = error;
    if (outcome?.status === "error" && outcome.askable) return "no-secret";
    if (code === "missing-secret" || code.endsWith("-required")) return "auth";
  }
  // Its key can be checked by a person. Anything else is the jump host's.
  const atJumpHost = error instanceof Error && isJumpHostError(error);
  if (atJumpHost && !code.startsWith("HOST_KEY_")) return "jump-host";
  if (/^proxy connection failed/i.test(message)) return "proxy";
  if (/authentication methods failed/i.test(message)) return "auth";
  // The host answered, but its key was never checked, so no login was sent.
  if (code === "HOST_KEY_UNVERIFIED") return "new-key";
  if (code === "HOST_KEY_CHANGED") return "host-key";
  if (code === "ECONNREFUSED") return "refused";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "dns";
  if (code === "EHOSTUNREACH" || code === "ENETUNREACH") return "unreachable";
  if (code === "ETIMEDOUT" || /timed? ?out/i.test(message)) return "timeout";
  if (/no matching host key format/i.test(message)) return "host-key-type";
  if (/host key|fingerprint/i.test(message)) return "host-key";
  return "other";
}

const TEXT_FIELDS = [
  "ip",
  "username",
  "authType",
  "password",
  "key",
  "keyPassword",
  "keyType",
  "socks5Host",
  "socks5Username",
  "socks5Password",
] as const;

/**
 * The form values a test may use. Anything missing keeps the saved value,
 * so a stored secret is used without the form ever holding it.
 */
export function formFields(
  input: Record<string, unknown>,
): Partial<SshConnectHost> {
  const out: Partial<SshConnectHost> = {};
  for (const key of TEXT_FIELDS) {
    const value = input[key];
    if (typeof value === "string") out[key] = value;
    // A login always has an address and a user, so those keep the saved one.
    else if (value === null && key !== "ip" && key !== "username") {
      out[key] = null;
    }
  }
  const port = Number(input.port);
  if (Number.isInteger(port) && port > 0 && port < 65536) out.port = port;
  const socksPort = Number(input.socks5Port);
  if (Number.isInteger(socksPort) && socksPort > 0 && socksPort < 65536)
    out.socks5Port = socksPort;
  if (typeof input.useSocks5 === "boolean") out.useSocks5 = input.useSocks5;
  if (typeof input.forceKeyboardInteractive === "boolean")
    out.forceKeyboardInteractive = input.forceKeyboardInteractive;
  if (Array.isArray(input.socks5ProxyChain))
    out.socks5ProxyChain = input.socks5ProxyChain;
  if (Array.isArray(input.jumpHosts)) {
    out.jumpHosts = input.jumpHosts
      .map((jump) => Number((jump as { hostId?: unknown })?.hostId))
      .filter((id) => Number.isInteger(id) && id > 0)
      .map((hostId) => ({ hostId }));
  }
  if (Array.isArray(input.portKnockSequence)) {
    out.portKnockSequence = input.portKnockSequence
      .map((knock) => knock as Record<string, unknown>)
      .filter((knock) => Number.isInteger(Number(knock?.port)))
      .map((knock) => ({
        port: Number(knock.port),
        protocol: knock.protocol === "udp" ? "udp" : "tcp",
        delay: Number(knock.delay) || 0,
      }));
  }
  if (input.sshOptions !== undefined)
    out.sshOptions = parseSshOptions(input.sshOptions);
  const credentialId = Number(input.credentialId);
  if (Number.isInteger(credentialId) && credentialId > 0)
    out.credentialId = credentialId;
  return out;
}

async function tryConnect(
  host: SshConnectHost,
  userId: string,
): Promise<TestResult> {
  try {
    const connection = await connectHost(host, {
      userId,
      purpose: "test",
      profile: "background",
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    connection.dispose();
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: classifyTestError(error) };
  }
}

/** Resolves a saved credential the user may use for this host. */
async function withCredential(
  host: SshConnectHost,
  userId: string,
): Promise<SshConnectHost> {
  if (host.authType !== "credential" || !host.credentialId) return host;
  const resolved = await resolveHostCredentials(
    host as unknown as Record<string, unknown>,
    userId,
  );
  return resolved as unknown as SshConnectHost;
}

/**
 * Tries to log in once and hangs up. With a saved host, only its owner may
 * try other values; anyone else tests the host as it is saved. A host that
 * is not saved yet never stores a host key.
 */
export async function testHostConnection(
  userId: string,
  hostId: number | null,
  input: Record<string, unknown>,
): Promise<TestResult> {
  const fields = formFields(input);
  if (hostId === null) {
    if (!fields.ip) return { ok: false, reason: "dns" };
    const host = {
      id: 0,
      port: 22,
      username: "",
      authType: "none",
      ...fields,
      ip: fields.ip,
      userId,
    } as SshConnectHost;
    return tryConnect(await withCredential(host, userId), userId);
  }

  let saved: SshConnectHost;
  try {
    saved = await resolveConnectHost(hostId, userId);
  } catch (error) {
    if (error instanceof SshConnectError) {
      return { ok: false, reason: classifyTestError(error) };
    }
    throw new TestHostNotFoundError();
  }
  if (saved.userId !== userId) return tryConnect(saved, userId);

  const moved =
    (fields.ip !== undefined && fields.ip !== saved.ip) ||
    (fields.port !== undefined && fields.port !== saved.port);
  let host: SshConnectHost = {
    ...saved,
    ...fields,
    // A new address must not be checked against, or saved to, the old key.
    id: moved ? 0 : saved.id,
    userId,
  };
  if (fields.authType === "credential" || fields.credentialId !== undefined) {
    host = await withCredential(host, userId);
  }
  return tryConnect(host, userId);
}

/**
 * The same test with a saved login in place of the host's own. Only the
 * host's owner may try another login on it.
 */
export async function testSavedLoginOnHost(
  userId: string,
  hostId: number,
  login: { id: number; username?: unknown },
): Promise<TestResult> {
  let saved: SshConnectHost;
  try {
    saved = await resolveConnectHost(hostId, userId);
  } catch (error) {
    if (error instanceof SshConnectError) {
      return { ok: false, reason: classifyTestError(error) };
    }
    throw new TestHostNotFoundError();
  }
  if (saved.userId !== userId) throw new TestHostNotFoundError();
  return testHostConnection(userId, hostId, {
    authType: "credential",
    credentialId: login.id,
    // Cleared so nothing the host saved stands in for it.
    password: null,
    key: null,
    keyPassword: null,
    ...(typeof login.username === "string" && login.username
      ? { username: login.username }
      : {}),
  });
}
