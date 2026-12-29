/**
 * The SSH auth types core always provides: password, key, credential, agent
 * and none. Everything else is a plugin, through ctx.auth.
 */

import ssh2 from "ssh2";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  isPrivateKeyPassphraseError,
  preparePrivateKeyForSSH2,
} from "../ssh-key-utils.js";
import { applyAgentAuth } from "../terminal-auth-helpers.js";
import { registerSshAuthProvider } from "./auth-provider-registry.js";
import type {
  MutableConnectConfig,
  SshAuthEnv,
  SshAuthOutcome,
  SshAuthProvider,
  SshConnectHost,
} from "./types.js";

function keyText(key: SshConnectHost["key"]): string {
  if (!key) return "";
  return Buffer.isBuffer(key) ? key.toString("utf8") : key;
}

async function preparePassword(
  config: MutableConnectConfig,
  host: SshConnectHost,
  env: SshAuthEnv,
): Promise<SshAuthOutcome> {
  if (!host.password) {
    return {
      status: "error",
      code: "missing-secret",
      message: "This host needs a password and none is saved",
      askable: true,
    };
  }
  // Forced keyboard-interactive answers the password prompt from the same
  // value instead of offering it up front.
  if (!host.forceKeyboardInteractive) {
    config.password = host.password;
  }
  env.log("info", "Using password authentication");
  return { status: "ready" };
}

async function prepareKey(
  config: MutableConnectConfig,
  host: SshConnectHost,
  env: SshAuthEnv,
): Promise<SshAuthOutcome> {
  const key = keyText(host.key);
  if (!key.trim()) {
    return {
      status: "error",
      code: "missing-secret",
      message: "This host needs an SSH key and none is saved",
      askable: true,
    };
  }

  const passphrase = host.keyPassword || undefined;
  try {
    config.privateKey = preparePrivateKeyForSSH2(key, passphrase);
  } catch (error) {
    if (isPrivateKeyPassphraseError(error)) {
      return {
        status: "error",
        code: "passphrase-required",
        message:
          "The SSH key is encrypted. Please enter the passphrase to unlock it.",
      };
    }
    return {
      status: "error",
      code: "invalid-key",
      message: `SSH key format error: ${getErrorMessage(error, "Invalid private key format")}`,
    };
  }

  // A key that parses in our own helper can still be encrypted with no
  // passphrase given; ssh2 only notices at connect time otherwise.
  const parsed = ssh2.utils.parseKey(config.privateKey as Buffer, passphrase);
  if (parsed instanceof Error) {
    if (isPrivateKeyPassphraseError(parsed)) {
      return {
        status: "error",
        code: "passphrase-required",
        message:
          "The SSH key is encrypted. Please enter the passphrase to unlock it.",
      };
    }
    return {
      status: "error",
      code: "invalid-key",
      message: `SSH key format error: ${parsed.message}`,
    };
  }

  if (passphrase) config.passphrase = passphrase;
  // Lets a server that wants key then password (or password only) still work.
  // ssh2 tries password first by default, so it has none left to answer with
  // once the key was accepted as the first step.
  if (host.password) {
    config.password = host.password;
    config.authHandler = ["publickey", "password", "keyboard-interactive"];
  }

  const certPublicKey = host.certPublicKey;
  if (certPublicKey && certPublicKey.trim()) {
    try {
      const { applyCertificateAuth } = await import("../ssh-certs.js");
      await applyCertificateAuth(
        config,
        env.client,
        {
          privateKey: config.privateKey as Buffer,
          certificate: certPublicKey,
          passphrase,
        },
        host.username,
      );
      env.log("info", "Using SSH key authentication with CA certificate");
      return { status: "ready" };
    } catch (certError) {
      env.log(
        "warning",
        `CA certificate setup failed, falling back to key only: ${getErrorMessage(certError)}`,
      );
    }
  }

  env.log("info", "Using SSH key authentication");
  return { status: "ready" };
}

const passwordProvider: SshAuthProvider = {
  type: "password",
  pluginId: "core",
  labelKey: "hosts.filterAuthPassword",
  quickConnect: true,
  credentialType: true,
  requiresSecret: true,
  prepare: preparePassword,
};

const keyProvider: SshAuthProvider = {
  type: "key",
  pluginId: "core",
  labelKey: "hosts.filterAuthKey",
  quickConnect: true,
  credentialType: true,
  requiresSecret: true,
  prepare: prepareKey,
};

/**
 * The resolver expands a credential into key or password before connect, so
 * this only runs when that expansion found something odd, like an unresolved
 * reference. It behaves like whichever secret is present.
 */
const credentialProvider: SshAuthProvider = {
  type: "credential",
  pluginId: "core",
  labelKey: "hosts.filterAuthCredential",
  quickConnect: true,
  requiresSecret: true,
  prepare: async (config, host, env) => {
    if (keyText(host.key).trim()) return prepareKey(config, host, env);
    if (host.password) return preparePassword(config, host, env);
    // An unsaved host (Quick Connect) names its credential by id. It is read
    // here on the server, so a use level share never reaches the browser.
    const expanded = await expandCredential(host, env.userId);
    if (expanded) {
      if (expanded.username && !config.username) {
        config.username = expanded.username;
      }
      if (keyText(expanded.key).trim()) {
        return prepareKey(config, expanded, env);
      }
      // With no password saved this says one is needed.
      return preparePassword(config, expanded, env);
    }
    return {
      status: "error",
      code: "missing-secret",
      message: "The stored credential for this host could not be resolved",
    };
  },
};

async function expandCredential(
  host: SshConnectHost,
  userId: string,
): Promise<SshConnectHost | null> {
  const credentialId = Number(
    (host as SshConnectHost & { credentialId?: unknown }).credentialId,
  );
  if (!Number.isInteger(credentialId) || credentialId <= 0) return null;
  const { findUsableCredential } = await import("../usable-credential.js");
  const credential = await findUsableCredential(credentialId, userId);
  if (!credential) return null;
  return {
    ...host,
    username: host.username || credential.username || host.username,
    password: credential.password ?? undefined,
    key: credential.privateKey ?? credential.key ?? undefined,
    keyPassword: host.keyPassword || credential.keyPassword || undefined,
    keyType: credential.keyType ?? undefined,
  } as SshConnectHost;
}

const agentProvider: SshAuthProvider = {
  type: "agent",
  pluginId: "core",
  labelKey: "hosts.filterAuthAgent",
  quickConnect: true,
  requiresSecret: true,
  prepare: async (config, host, env) => {
    const result = await applyAgentAuth(config, host.sshOptions);
    if ("error" in result) {
      return { status: "error", code: "failed", message: result.error };
    }
    env.log("info", `SSH agent configured (socket: ${result.socketPath})`);
    return { status: "ready" };
  },
};

const noneProvider: SshAuthProvider = {
  type: "none",
  pluginId: "core",
  labelKey: "hosts.filterAuthNone",
  quickConnect: true,
  // Keyboard-interactive only: a background poll would fire a live prompt
  // (a RADIUS or Duo push) with nobody there to answer it.
  supportsBackground: false,
  prepare: async (_config, _host, env) => {
    env.log("info", "Using keyboard-interactive authentication");
    return { status: "ready" };
  },
};

const BUILTIN_SSH_AUTH_PROVIDERS: readonly SshAuthProvider[] = [
  passwordProvider,
  keyProvider,
  credentialProvider,
  agentProvider,
  noneProvider,
];

export function registerBuiltinSshAuthProviders(): () => void {
  const disposers = BUILTIN_SSH_AUTH_PROVIDERS.map((provider) =>
    registerSshAuthProvider(provider),
  );
  return () => disposers.forEach((dispose) => dispose());
}
