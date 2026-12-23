import type { Client } from "ssh2";
import { explainHostKeyRefusal } from "../host-key-policy.js";
import {
  WITHHELD_LOGIN_MESSAGE,
  sharedLoginWithheld,
} from "../../sync/withheld-login.js";
import type { WebSocket } from "ws";
import { buildSSHAlgorithms } from "../ssh-algorithms.js";
import { SSHHostKeyVerifier } from "../host-key-verifier.js";
import { resolveSshKeepalive } from "../ssh-keepalive.js";
import {
  SshAuthProviderMissingError,
  awaitSshAuthProvider,
} from "./auth-provider-registry.js";
import { ensureCoreSshAuthProviders } from "./core-providers.js";
import { observeConnection, recordHostKey } from "./connection-details.js";
import { ConnectPolicyError, assertConnectAllowed } from "../connect-policy.js";
import type {
  MutableConnectConfig,
  SshAuthEnv,
  SshAuthLog,
  SshAuthOutcome,
  SshAuthProvider,
  SshConnectHost,
  SshConnectProfile,
  SshConnectPurpose,
} from "./types.js";

interface PurposeDefaults {
  keepaliveIntervalMs: number;
  keepaliveCountMax: number;
  /** Let the host's sshOptions.keepalive* override the defaults. */
  hostKeepalive: boolean;
  readyTimeout: number;
  /** Socket idle timeout, when the transport set one. */
  socketTimeout?: number;
  env: Record<string, string> | null;
}

const TERMINAL_ENV: Record<string, string> = {
  TERM: "xterm-256color",
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
  LC_CTYPE: "en_US.UTF-8",
  LC_MESSAGES: "en_US.UTF-8",
  LC_MONETARY: "en_US.UTF-8",
  LC_NUMERIC: "en_US.UTF-8",
  LC_TIME: "en_US.UTF-8",
  LC_COLLATE: "en_US.UTF-8",
  COLORTERM: "truecolor",
};

const BASIC_ENV: Record<string, string> = {
  TERM: "xterm-256color",
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
};

const PROFILE_DEFAULTS: Record<SshConnectProfile, PurposeDefaults> = {
  terminal: {
    keepaliveIntervalMs: 30000,
    keepaliveCountMax: 5,
    hostKeepalive: true,
    readyTimeout: 120000,
    socketTimeout: 120000,
    env: TERMINAL_ENV,
  },
  session: {
    keepaliveIntervalMs: 60000,
    keepaliveCountMax: 5,
    hostKeepalive: true,
    readyTimeout: 60000,
    env: TERMINAL_ENV,
  },
  stream: {
    keepaliveIntervalMs: 30000,
    keepaliveCountMax: 120,
    hostKeepalive: false,
    readyTimeout: 60000,
    env: null,
  },
  forward: {
    keepaliveIntervalMs: 30000,
    keepaliveCountMax: 3,
    hostKeepalive: true,
    readyTimeout: 60000,
    env: null,
  },
  background: {
    keepaliveIntervalMs: 30000,
    keepaliveCountMax: 3,
    hostKeepalive: false,
    readyTimeout: 30000,
    env: BASIC_ENV,
  },
  jump: {
    keepaliveIntervalMs: 30000,
    keepaliveCountMax: 3,
    hostKeepalive: false,
    readyTimeout: 60000,
    env: null,
  },
};

export function getProfileDefaults(
  profile: SshConnectProfile = "background",
): PurposeDefaults {
  return PROFILE_DEFAULTS[profile];
}

interface BuildConnectConfigOptions {
  /** Acting user: host key trust, certificates and tokens are per user. */
  userId: string;
  purpose: SshConnectPurpose;
  /** Keepalive and timeout defaults. Defaults to "background". */
  profile?: SshConnectProfile;
  client: Client;
  /** Server-side host id when it differs from host.id (sync-id lookups). */
  serverHostId?: number;
  /** Terminal socket for the changed-host-key prompt. */
  hostKeySocket?: WebSocket | null;
  interactive?: boolean;
  /** Plugin id that asked for the connection, or "core". For connect policies. */
  origin?: string;
  log?: SshAuthLog;
  /** Applied after the purpose defaults and before auth is prepared. */
  overrides?: Partial<MutableConnectConfig>;
}

interface BuiltConnectConfig {
  config: MutableConnectConfig;
  provider: SshAuthProvider | null;
  outcome: SshAuthOutcome;
  env: SshAuthEnv;
}

const noopLog: SshAuthLog = () => {};

function stripIpv6Brackets(ip: string): string {
  return ip?.replace(/^\[|\]$/g, "") || ip;
}

/**
 * Builds the ssh2 config for one host: base settings for the purpose, the
 * host verifier, then the auth provider's prepare step. Never connects.
 */
export async function buildConnectConfig(
  host: SshConnectHost,
  options: BuildConnectConfigOptions,
): Promise<BuiltConnectConfig> {
  ensureCoreSshAuthProviders();

  const profile = options.profile ?? "background";
  const defaults = PROFILE_DEFAULTS[profile];
  const authType = host.authType || "none";
  const serverHostId = options.serverHostId ?? host.id;
  const isJumpHost = profile === "jump";
  const sshOptions = host.sshOptions ?? undefined;

  const keepalive = defaults.hostKeepalive
    ? resolveSshKeepalive(
        sshOptions?.keepaliveInterval,
        sshOptions?.keepaliveCountMax,
        defaults.keepaliveIntervalMs,
        defaults.keepaliveCountMax,
      )
    : {
        keepaliveInterval: defaults.keepaliveIntervalMs,
        keepaliveCountMax: defaults.keepaliveCountMax,
      };

  const preloaded = serverHostId
    ? await SSHHostKeyVerifier.preloadHostData(serverHostId)
    : null;

  observeConnection(options.client, {
    userId: options.userId,
    hostId: serverHostId || null,
    name: String(host.name || host.ip),
    address: host.ip,
    port: host.port || 22,
    username: host.username,
    purpose: String(options.purpose),
  });

  const config: MutableConnectConfig = {
    host: stripIpv6Brackets(host.ip),
    port: host.port || 22,
    username: host.username,
    // A jump hop with no auth never answered prompts before either.
    tryKeyboard: isJumpHost ? authType !== "none" : true,
    ...keepalive,
    readyTimeout: defaults.readyTimeout,
    tcpKeepAlive: true,
    tcpKeepAliveInitialDelay: 30000,
    hostVerifier: recordHostKey(
      options.client,
      await SSHHostKeyVerifier.createHostVerifier(
        serverHostId,
        host.ip,
        host.port || 22,
        options.hostKeySocket ?? null,
        options.userId,
        isJumpHost,
        preloaded,
        {
          onRefused: (code) => {
            if (options.client) explainHostKeyRefusal(options.client, code);
          },
        },
      ),
    ),
    algorithms: buildSSHAlgorithms(sshOptions?.allowLegacyAlgorithms !== false),
  };
  if (defaults.env) config.env = { ...defaults.env };
  if (defaults.socketTimeout) config.timeout = defaults.socketTimeout;

  const env: SshAuthEnv = {
    client: options.client,
    userId: options.userId,
    hostId: serverHostId,
    purpose: options.purpose,
    interactive: options.interactive ?? false,
    log: options.log ?? noopLog,
  };

  if (await sharedLoginWithheld(host as unknown as Record<string, unknown>)) {
    config.hostVerifier = () => false;
    return {
      config,
      provider: null,
      env,
      outcome: {
        status: "error",
        code: "missing-secret",
        message: WITHHELD_LOGIN_MESSAGE,
      },
    };
  }

  try {
    await assertConnectAllowed({
      userId: options.userId,
      hostId: serverHostId,
      protocol: "ssh",
      purpose: String(options.purpose),
      profile,
      interactive: options.interactive ?? false,
      origin: options.origin ?? "core",
    });
  } catch (error) {
    if (error instanceof ConnectPolicyError) {
      // A caller that ignores the outcome still can't connect with this.
      config.hostVerifier = () => false;
      return {
        config,
        provider: null,
        env,
        outcome: {
          status: "error",
          code: error.code,
          message: error.message,
          ...(error.result.requestTab
            ? { requestTab: error.result.requestTab }
            : {}),
          ...(error.result.requestKind
            ? { requestKind: error.result.requestKind }
            : {}),
        },
      };
    }
    throw error;
  }

  let provider: SshAuthProvider;
  try {
    provider = await awaitSshAuthProvider(authType);
  } catch (error) {
    if (error instanceof SshAuthProviderMissingError) {
      return {
        config,
        provider: null,
        env,
        outcome: {
          status: "error",
          code: "provider-missing",
          message: error.message,
        },
      };
    }
    throw error;
  }

  if (provider.connectOptions) {
    Object.assign(config, await provider.connectOptions(host, options.purpose));
  }
  if (options.overrides) {
    Object.assign(config, options.overrides);
  }

  const outcome = await provider.prepare(config, host, env);
  return { config, provider, outcome, env };
}
