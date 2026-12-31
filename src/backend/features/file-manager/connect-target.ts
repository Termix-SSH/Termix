import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  HostAddressMismatchError,
  HostLoginRequiredError,
  HostNotOnThisServerError,
  type createConnectionLog,
} from "./host-identity.js";
import type { FeatureLogger } from "../shared/logger.js";
import {
  hostAddressMismatch,
  resolveServerHostId,
} from "../shared/host-identity.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

export type ConnectLog = (
  ...entry: Parameters<typeof createConnectionLog>
) => void;

/** What the client sends to open a session. */
export interface ConnectBody {
  sessionId: string;
  hostId?: number;
  syncId?: string | null;
  ip: string;
  port: number;
  username: string;
  password?: string;
  sshKey?: string;
  keyPassword?: string;
  authType?: string;
  credentialId?: number | null;
  userTypedLogin?: boolean;
  jumpHosts?: SshConnectHost["jumpHosts"];
  useSocks5?: boolean;
  socks5Host?: string;
  socks5Port?: number;
  socks5Username?: string;
  socks5Password?: string;
  socks5ProxyChain?: SshConnectHost["socks5ProxyChain"];
}

export interface ConnectTarget {
  /** Without an authType there is nothing to log in with. */
  host: SshConnectHost;
  sudoPassword?: string;
  scpLegacy: boolean;
}

/** The person has to send something else, and the message says what. */
export class ConnectInputError extends Error {}

type ResolvedHost = NonNullable<
  Awaited<ReturnType<FeatureContext["ssh"]["resolveHost"]>>
>;

/**
 * The host id came from whichever database the client is displaying. If this
 * server has a different machine under that id, refuse rather than browse,
 * edit or delete files on the wrong host.
 */
function assertResolvedHost(
  clientIp: unknown,
  hostSyncId: string | null | undefined,
  resolvedHost: { ip?: string; loginRequired?: boolean } | null | undefined,
  hostId: number,
  userId: string,
  fileLogger: FeatureLogger,
): void {
  if (resolvedHost?.loginRequired === true) throw new HostLoginRequiredError();
  if (hostSyncId) {
    if (resolvedHost) return;
    fileLogger.error(
      "Refusing SFTP connection: host is not known to this server",
      undefined,
      { operation: "file_manager_host_sync_id_unknown", hostId, userId },
    );
    throw new HostNotOnThisServerError();
  }

  if (!hostAddressMismatch(clientIp, resolvedHost?.ip)) return;

  fileLogger.error(
    "Refusing SFTP connection: host id resolves to a different address here",
    undefined,
    {
      operation: "file_manager_host_id_mismatch",
      hostId,
      userId,
      clientIp,
      resolvedIp: resolvedHost?.ip,
    },
  );
  throw new HostAddressMismatchError();
}

/** Who to log in as, for a host whose own login is used. */
function savedUsername(saved: ResolvedHost, typed: unknown): string {
  if (!isAskUsername(saved.username)) return saved.username;
  // A host saved as "$ask" logs in as whoever the person typed.
  const name = String(typed ?? "").trim();
  if (!isValidLoginName(name))
    throw new ConnectInputError("Type the username to log in as");
  return name;
}

/** The saved host with either the typed login or its own. */
async function savedTarget(
  ctx: FeatureContext,
  body: ConnectBody,
  saved: ResolvedHost,
  log: ConnectLog,
): Promise<ConnectTarget> {
  const id = resolveServerHostId(body.hostId ?? null, saved) ?? 0;
  const scpLegacy =
    (await ctx.settings.getHost<boolean>(id, "scpLegacy")) === true;
  if (saved.jumpHosts?.length) {
    log(
      "info",
      "jump",
      `Loaded ${saved.jumpHosts.length} jump host(s) from server-side host data`,
    );
  }
  // A saved host is always reached the way it is saved.
  const host = {
    id,
    ip: saved.ip,
    port: saved.port,
    sshOptions: saved.sshOptions ?? null,
    jumpHosts: saved.jumpHosts,
    useSocks5: saved.useSocks5,
    socks5Host: saved.socks5Host,
    socks5Port: saved.socks5Port,
    socks5Username: saved.socks5Username,
    socks5Password: saved.socks5Password,
    socks5ProxyChain: saved.socks5ProxyChain,
    portKnockSequence: saved.portKnockSequence,
  };
  const sudoPassword = saved.sudoPassword as string | undefined;

  // A typed login is used as typed. A saved credential with nothing in it
  // must not replace what was just typed.
  const empty = !(saved.password || saved.key);
  const typed = body.password || body.sshKey;
  if (typed && (!body.credentialId || body.userTypedLogin || empty)) {
    return {
      host: {
        ...host,
        ...typedLogin(body),
        username: body.username || saved.username,
      } as SshConnectHost,
      sudoPassword,
      scpLegacy,
    };
  }
  const username = savedUsername(saved, body.username);
  log("info", "sftp_auth", "Credentials resolved from server-side host data");
  return {
    host: {
      ...host,
      username,
      authType: saved.authType,
      password: saved.password,
      key: saved.key,
      keyPassword: body.keyPassword || saved.keyPassword,
      certPublicKey: saved.certPublicKey,
    } as SshConnectHost,
    sudoPassword,
    scpLegacy,
  };
}

const typedLogin = (body: ConnectBody) => ({
  authType: body.authType,
  password: body.password,
  key: body.sshKey,
  keyPassword: body.keyPassword,
});

/** Where to connect and how to log in: the saved host, or what was typed. */
export async function resolveConnectTarget(
  ctx: FeatureContext,
  body: ConnectBody,
  userId: string,
  log: ConnectLog,
  fileLogger: FeatureLogger,
): Promise<ConnectTarget> {
  let target: ConnectTarget | null = null;
  if (body.hostId || body.syncId) {
    try {
      const saved = await ctx.ssh.resolveHost(body.hostId as number, {
        syncId: body.syncId,
        allowMissingLogin: true,
      });
      assertResolvedHost(
        body.ip,
        body.syncId,
        saved,
        body.hostId as number,
        userId,
        fileLogger,
      );
      if (saved) target = await savedTarget(ctx, body, saved, log);
    } catch (error) {
      if (
        error instanceof HostAddressMismatchError ||
        error instanceof HostNotOnThisServerError ||
        error instanceof ConnectInputError
      )
        throw error;
      fileLogger.warn(`Failed to resolve host credentials for ${body.hostId}`, {
        operation: "ssh_credentials",
        hostId: body.hostId,
        error: getErrorMessage(error),
      });
    }
  }
  target ??= {
    host: {
      // 0 means nothing saved, the same as Quick Connect.
      id: 0,
      ip: body.ip,
      port: body.port,
      username: body.username,
      ...typedLogin(body),
      sshOptions: null,
      jumpHosts: body.jumpHosts,
      useSocks5: body.useSocks5,
      socks5Host: body.socks5Host,
      socks5Port: body.socks5Port,
      socks5Username: body.socks5Username,
      socks5Password: body.socks5Password,
      socks5ProxyChain: body.socks5ProxyChain,
    } as SshConnectHost,
    scpLegacy: false,
  };
  const { host } = target;
  host.userId = userId;
  host.authType ||= host.key ? "key" : host.password ? "password" : undefined;
  return target;
}
