import { applyCertificateAuth } from "../../hosts/ssh-certs.js";
import type {
  SshAuthProvider,
  SshConnectHost,
  SshInteractionRequest,
} from "../../hosts/connect/types.js";
import type { FeatureContext } from "../types.js";
import type { SignInSocket } from "../shared/sign-in-socket.js";
import type { AuthSessions } from "./auth-session.js";
import type { CertStore } from "./cert-store.js";
import {
  toConfig,
  type ProfileRow,
  type ProfileStore,
} from "./profile-store.js";
import { parseHostList, type StepCaSessions } from "./step-ca-session.js";
import type { TokenStore } from "./token-store.js";
import { isStepCa, normalizeAddr, providerLabel } from "./vault-client.js";
import { getErrorMessage } from "../../utils/error-message.js";

const AUTH_TYPE = "ssh-cert";
/** The Vault plugin's type, now an alias. Its sign-in messages keep the name. */
const VAULT_ALIAS = "vault";
/** The Step CA plugin's type, now an alias. Its sign-in messages keep the name. */
export const STEP_CA_ALIAS = "stepca";
/** kv key: the profile the Step CA admin settings became. */
export const STEP_CA_PROFILE_KEY = "stepCaProfileId";

const AUTH_FAILED_PATTERN = /All configured authentication methods failed/i;
// A certificate signed this recently that the server still refuses would be
// refused again, so the user gets an error instead of another sign-in.
const FRESH_MS = 2 * 60 * 1000;

type ProviderShape = Omit<SshAuthProvider, "pluginId">;
type HostRef = Pick<SshConnectHost, "id" | "userId">;

export interface ProviderDeps {
  ctx: FeatureContext;
  profiles: ProfileStore;
  tokens: TokenStore;
  certs: CertStore;
  vaultSessions: AuthSessions;
  stepCaSessions: StepCaSessions;
  /** False while the step-ca feature, which serves its callback, is off. */
  stepCaCallbackServed: () => boolean;
  /** The user who owns a host, for the profile check. */
  hostOwner: (hostId: number, actor: string) => Promise<string | null>;
}

/** The admin's private hosts list. */
async function privateHosts(ctx: FeatureContext): Promise<string[]> {
  return parseHostList((await ctx.settings.getAll("admin")).privateHosts);
}

function hostnameOf(addr: string): string | null {
  try {
    return new URL(normalizeAddr(addr)).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Whether a profile may point at a private or loopback signer: a shared
 * profile, one whose owner may share profiles (admins by default), or one
 * whose host an admin listed in the private hosts setting. Anyone else could
 * otherwise aim the server at internal addresses.
 */
export async function mayReachPrivateVault(
  ctx: FeatureContext,
  profile: Pick<ProfileRow, "userId" | "shared" | "vaultAddr">,
): Promise<boolean> {
  if (await isTrusted(ctx, profile)) return true;
  const host = hostnameOf(profile.vaultAddr);
  return !!host && (await privateHosts(ctx)).includes(host);
}

async function isTrusted(
  ctx: FeatureContext,
  profile: Pick<ProfileRow, "userId" | "shared">,
): Promise<boolean> {
  return !!profile.shared || (await ctx.rbac.hasFor(profile.userId, "share"));
}

/**
 * The private hosts a step-ca sign-in may reach: the admin's list, plus the
 * CA itself for a trusted profile. A private identity provider has to be on
 * the list.
 */
export async function stepCaPrivateHosts(
  ctx: FeatureContext,
  profile: Pick<ProfileRow, "userId" | "shared" | "vaultAddr">,
): Promise<string[]> {
  const list = await privateHosts(ctx);
  const host = hostnameOf(profile.vaultAddr);
  if (host && !list.includes(host) && (await isTrusted(ctx, profile))) {
    list.push(host);
  }
  return list;
}

/**
 * The profile a host connects with. Only a shared profile or one the host's
 * owner owns counts, so a host cannot borrow someone else's private profile
 * by its id. A "stepca" host without a step-ca profile of its own uses the
 * one the Step CA settings became.
 */
async function profileForHost(
  deps: Pick<ProviderDeps, "ctx" | "profiles">,
  host: HostRef,
  wantsStepCa: boolean,
): Promise<ProfileRow | null> {
  const { ctx, profiles } = deps;
  const allowed = (profile: ProfileRow | null) =>
    profile &&
    (!host.userId || profile.shared || profile.userId === host.userId)
      ? profile
      : null;
  const byId = async (raw: unknown) => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? profiles.findById(id) : null;
  };

  const own = allowed(
    await byId(await ctx.settings.getHost(host.id, "profileId")),
  );
  if (!wantsStepCa || (own && isStepCa(own.provider))) return own;
  return allowed(await byId(await ctx.kv.get(STEP_CA_PROFILE_KEY)));
}

/**
 * One SSH certificate auth type for Vault, OpenBao and step-ca profiles,
 * plus the two old plugin types as hidden aliases. Without a usable
 * certificate the terminal is asked for a browser sign-in, named after the
 * profile's kind ("vault_auth_required" or "stepca_auth_required") so 26.12
 * clients keep working; the alias with that name runs it.
 */
export function createProviders(deps: ProviderDeps): ProviderShape[] {
  const { ctx, tokens, certs } = deps;
  // What prepare last applied, so the synchronous failure hook knows it.
  const applied = new Map<
    string,
    {
      interaction: string;
      profileId: number;
      stepCa: boolean;
      signedAt: number;
    }
  >();
  const key = (userId: string, hostId: number) => `${userId}:${hostId}`;

  const prepare: ProviderShape["prepare"] = async (config, host, env) => {
    const wantsStepCa = host.authType === STEP_CA_ALIAS;
    const profile = await profileForHost(deps, host, wantsStepCa);
    if (!profile) {
      return {
        status: "error",
        code: "failed",
        message: wantsStepCa
          ? "Step CA is not set up. Pick an SSH certificate profile for this host."
          : "Host has no SSH certificate profile configured",
      };
    }
    const stepCa = isStepCa(profile.provider);
    const interaction = stepCa ? STEP_CA_ALIAS : VAULT_ALIAS;
    const label = providerLabel(profile.provider);
    const cert = stepCa
      ? await certs.get(env.userId, env.hostId)
      : await tokens.get(env.userId, profile.id);
    if (!cert) {
      env.log("info", "No valid SSH certificate found, requesting sign-in");
      return {
        status: "interaction-required",
        interaction,
        message: `${label} sign-in required. Please open a Terminal connection to this host first.`,
        ...(stepCa ? {} : { flag: "requiresVaultAuth" }),
      };
    }
    try {
      await applyCertificateAuth(
        config,
        env.client,
        { privateKey: cert.privateKey, certificate: cert.sshCert },
        host.username,
      );
    } catch (error) {
      return {
        status: "error",
        code: "failed",
        message: `${label} certificate authentication failed: ${getErrorMessage(
          error,
        )}`,
      };
    }
    applied.set(key(env.userId, env.hostId), {
      interaction,
      profileId: profile.id,
      stepCa,
      signedAt: Date.parse(cert.createdAt) || 0,
    });
    env.log("info", "Using cached SSH certificate");
    return { status: "ready" };
  };

  const onAuthFailed: ProviderShape["onAuthFailed"] = (_host, env, context) => {
    if (!AUTH_FAILED_PATTERN.test(context.error.message)) return undefined;
    const last = applied.get(key(env.userId, env.hostId));
    if (!last) return undefined;
    applied.delete(key(env.userId, env.hostId));
    ctx.log.warn("SSH certificate was refused, forgetting it");
    const forget = last.stepCa
      ? certs.remove(env.userId, env.hostId)
      : tokens.remove(env.userId, last.profileId);
    void forget.catch(() => undefined);
    if (Date.now() - last.signedAt < FRESH_MS) {
      return {
        status: "error",
        code: "failed",
        message:
          "The server refused a newly signed SSH certificate. Check that it trusts the CA and that the certificate names this user.",
      };
    }
    return {
      status: "interaction-required",
      interaction: last.interaction,
      message: "The SSH certificate failed or expired. Please sign in again.",
    };
  };

  const startInteraction =
    (wantsStepCa: boolean) =>
    async (request: SshInteractionRequest): Promise<void> => {
      const socket = request.socket as unknown as SignInSocket;
      const owner = await deps.hostOwner(request.hostId, request.userId);
      const profile = await profileForHost(
        deps,
        { id: request.hostId, userId: owner },
        wantsStepCa,
      );
      if (!profile) {
        throw new Error("No SSH certificate profile configured for this host");
      }
      if (!isStepCa(profile.provider)) {
        await deps.vaultSessions.start({
          userId: request.userId,
          hostId: request.hostId,
          profile: {
            ...toConfig(profile),
            allowPrivate: await mayReachPrivateVault(ctx, profile),
          },
          socket,
          requestOrigin: request.requestOrigin,
        });
        return;
      }
      if (!deps.stepCaCallbackServed()) {
        socket.send(
          JSON.stringify({
            type: "stepca_config_error",
            requestId: "",
            error:
              "The Step CA feature is off, so its sign-in cannot finish. An administrator can turn it on in Plugins.",
          }),
        );
        return;
      }
      await deps.stepCaSessions.start({
        userId: request.userId,
        hostId: request.hostId,
        username: request.host.username,
        profile: {
          caUrl: profile.vaultAddr,
          fingerprint: profile.fingerprint,
          provisioner: profile.provisioner,
          requireUsernamePrincipal: !!profile.requireUsernamePrincipal,
          allowedPrivateHosts: await stepCaPrivateHosts(ctx, profile),
        },
        socket: request.socket as never,
        requestOrigin: request.requestOrigin,
      });
    };

  const base = {
    labelKey: "hosts.filterAuthSshCert",
    descriptionKey: "editor.certHint",
    needsUserInteraction: true,
    supportsBackground: false,
    prepare,
    onAuthFailed,
  } satisfies Partial<ProviderShape>;

  return [
    { ...base, type: AUTH_TYPE },
    {
      ...base,
      type: VAULT_ALIAS,
      aliasOf: AUTH_TYPE,
      interaction: VAULT_ALIAS,
      startInteraction: startInteraction(false),
      cancelInteraction: (request) => {
        deps.vaultSessions.cancel(
          request.userId,
          request.hostId,
          request.requestId,
        );
      },
    },
    {
      ...base,
      type: STEP_CA_ALIAS,
      aliasOf: AUTH_TYPE,
      interaction: STEP_CA_ALIAS,
      startInteraction: startInteraction(true),
      cancelInteraction: (request) => {
        if (request.requestId) {
          deps.stepCaSessions.cancel(request.userId, request.requestId);
        }
      },
    },
  ];
}
