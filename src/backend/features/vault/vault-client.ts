import crypto from "node:crypto";
import {
  generateSshKeyPair,
  type SshKeyKind,
} from "../../plugins/sdk/ssh-keys.js";
import type { PluginFetch } from "../../plugins/sdk/backend.js";
import { readTextLimited } from "../../utils/read-limited.js";
import { getErrorMessage } from "../../utils/error-message.js";

const MAX_ANSWER_BYTES = 5 * 1024 * 1024;
/** For the whole answer, so a server that stalls halfway gives an error. */
const ANSWER_TIMEOUT_MS = 30_000;

/**
 * The Vault HTTP API for SSH signing, which OpenBao speaks too: an OIDC login
 * for a short-lived token, then the SSH secrets engine signs an ephemeral
 * public key. No token or long-lived key is ever stored.
 */

/** Profile kinds. step-ca profiles go through step-ca-client.ts instead. */
export const PROVIDERS = ["vault", "openbao", "step-ca"] as const;
export type SignerProvider = (typeof PROVIDERS)[number];

export function isProvider(value: unknown): value is SignerProvider {
  return (PROVIDERS as readonly unknown[]).includes(value);
}

export function isStepCa(provider: string | null | undefined): boolean {
  return provider === "step-ca";
}

/** The product name for messages. */
export function providerLabel(provider: string | null | undefined): string {
  if (provider === "openbao") return "OpenBao";
  if (provider === "step-ca") return "Step CA";
  return "Vault";
}

export interface VaultProfileConfig {
  id: number;
  provider?: string | null;
  vaultAddr: string;
  vaultNamespace?: string | null;
  oidcMount?: string | null;
  oidcRole?: string | null;
  sshMount?: string | null;
  sshRole: string;
  validPrincipals?: string | null;
  keyType?: string | null;
  /** step-ca only: the root certificate's SHA-256. */
  fingerprint?: string | null;
  /** step-ca only: the OIDC provisioner's name. */
  provisioner?: string | null;
  /** step-ca only: the certificate must name the host's login user. */
  requireUsernamePrincipal?: boolean;
  /** May reach a private or loopback Vault address. See mayReachPrivateVault. */
  allowPrivate?: boolean;
}

export interface EphemeralKeyPair {
  privateKey: string;
  publicKey: string;
}

/** The parts of a Vault or OpenBao answer that are read here. */
interface VaultJson {
  errors?: unknown;
  data?: { auth_url?: string; signed_key?: string };
  auth?: { client_token?: string };
}

export function normalizeAddr(addr: string): string {
  return addr.trim().replace(/(?<!\/)\/+$/, "");
}

function trimMount(mount: string | null | undefined, fallback: string): string {
  return (mount?.trim() || fallback).replace(/^\/+|(?<!\/)\/+$/g, "");
}

function vaultHeaders(profile: VaultProfileConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (profile.vaultNamespace?.trim()) {
    headers["X-Vault-Namespace"] = profile.vaultNamespace.trim();
  }
  return headers;
}

/**
 * The profile's own Vault server may be private only when the profile was
 * cleared for it. Nothing else private is ever reachable.
 */
export function allowedHosts(profile: VaultProfileConfig): string[] {
  if (!profile.allowPrivate) return [];
  try {
    return [new URL(normalizeAddr(profile.vaultAddr)).hostname];
  } catch {
    return [];
  }
}

const MAX_ERROR_LENGTH = 300;

async function vaultRequest(
  fetch: PluginFetch,
  profile: VaultProfileConfig,
  url: string,
  method: "GET" | "POST",
  headers: Record<string, string>,
  body?: Record<string, unknown>,
): Promise<VaultJson | undefined> {
  const label = providerLabel(profile.provider);
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      allowPrivateHosts: allowedHosts(profile),
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(
      `Failed to reach ${label} at ${url.split("?")[0]}: ${getErrorMessage(e)}`,
    );
  }

  const text = await readTextLimited(response, MAX_ANSWER_BYTES);
  let json: VaultJson | undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      // not JSON
    }
  }

  if (!response.ok) {
    const errs =
      json && Array.isArray(json.errors) && json.errors.length
        ? json.errors.join("; ")
        : `HTTP ${response.status}`;
    throw new Error(
      `${label} request failed (${response.status}): ${errs.slice(0, MAX_ERROR_LENGTH)}`,
    );
  }
  return json;
}

/** An ephemeral SSH keypair in OpenSSH format. */
export function generateEphemeralKeyPair(
  keyType?: string | null,
): EphemeralKeyPair {
  const wanted = (keyType || "ssh-ed25519").trim();
  const type: SshKeyKind =
    wanted === "ssh-rsa" || wanted === "ecdsa-sha2-nistp256"
      ? wanted
      : "ssh-ed25519";
  const pair = generateSshKeyPair(type);
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
}

/**
 * Starts an OIDC login. `redirectUri` must be allowed by the OIDC role's
 * allowed_redirect_uris and by the identity provider.
 */
export async function startVaultOidc(
  fetch: PluginFetch,
  profile: VaultProfileConfig,
  redirectUri: string,
): Promise<{ authUrl: string; state: string; clientNonce: string }> {
  const addr = normalizeAddr(profile.vaultAddr);
  const mount = trimMount(profile.oidcMount, "oidc");
  const clientNonce = crypto.randomBytes(20).toString("hex");

  const json = await vaultRequest(
    fetch,
    profile,
    `${addr}/v1/auth/${mount}/oidc/auth_url`,
    "POST",
    vaultHeaders(profile),
    {
      role: profile.oidcRole?.trim() || "",
      redirect_uri: redirectUri,
      client_nonce: clientNonce,
    },
  );

  const authUrl: string | undefined = json?.data?.auth_url;
  if (!authUrl) {
    // It answers 200 with an empty address when the role or the redirect
    // address is not allowed, and only its own log says which.
    const role = profile.oidcRole?.trim();
    throw new Error(
      `${providerLabel(profile.provider)} did not return an OIDC auth_url. Check that ${role ? `the role "${role}"` : "the default role"} exists on "${mount}" and that its allowed_redirect_uris has ${redirectUri}`,
    );
  }

  // The server puts its own state in the auth_url; the callback is matched on it.
  let state = "";
  try {
    state = new URL(authUrl).searchParams.get("state") || "";
  } catch {
    const m = authUrl.match(/[?&]state=([^&]+)/);
    state = m ? decodeURIComponent(m[1]) : "";
  }
  if (!state) {
    throw new Error(
      `Could not determine OIDC state from the ${providerLabel(profile.provider)} auth_url`,
    );
  }

  return { authUrl, state, clientNonce };
}

/** Completes the OIDC callback and returns a short-lived token. */
export async function completeVaultOidc(
  fetch: PluginFetch,
  profile: VaultProfileConfig,
  params: { state: string; code: string; clientNonce: string },
): Promise<string> {
  const addr = normalizeAddr(profile.vaultAddr);
  const mount = trimMount(profile.oidcMount, "oidc");

  const url = new URL(`${addr}/v1/auth/${mount}/oidc/callback`);
  url.searchParams.set("state", params.state);
  url.searchParams.set("code", params.code);
  url.searchParams.set("client_nonce", params.clientNonce);

  const json = await vaultRequest(
    fetch,
    profile,
    url.toString(),
    "GET",
    vaultHeaders(profile),
  );
  const token: string | undefined = json?.auth?.client_token;
  if (!token) {
    throw new Error(
      `${providerLabel(profile.provider)} OIDC callback did not return a client token`,
    );
  }
  return token;
}

/** Signs an SSH public key, returning the OpenSSH certificate line. */
export async function signWithVault(
  fetch: PluginFetch,
  profile: VaultProfileConfig,
  vaultToken: string,
  publicKey: string,
): Promise<string> {
  const addr = normalizeAddr(profile.vaultAddr);
  const mount = trimMount(profile.sshMount, "ssh-client-signer");

  const body: Record<string, unknown> = {
    public_key: publicKey.trim(),
    cert_type: "user",
  };
  if (profile.validPrincipals?.trim()) {
    body.valid_principals = profile.validPrincipals.trim();
  }

  const json = await vaultRequest(
    fetch,
    profile,
    `${addr}/v1/${mount}/sign/${encodeURIComponent(profile.sshRole.trim())}`,
    "POST",
    { ...vaultHeaders(profile), "X-Vault-Token": vaultToken },
    body,
  );
  const signedKey: string | undefined = json?.data?.signed_key;
  if (!signedKey) {
    throw new Error(
      `${providerLabel(profile.provider)} sign response did not include a signed_key`,
    );
  }
  return signedKey.trim();
}

/**
 * The "valid before" Unix timestamp of an OpenSSH certificate, or 0 when it
 * cannot be parsed (the caller then uses a short fallback).
 */
export function parseCertValidBefore(signedKey: string): number {
  try {
    const parts = signedKey.trim().split(/\s+/);
    if (parts.length < 2) return 0;
    const certType = parts[0];
    const blob = Buffer.from(parts[1], "base64");

    let pos = 0;
    const skipString = (): void => {
      const len = blob.readUInt32BE(pos);
      pos += 4 + len;
    };
    const readUint64 = (): number => {
      const hi = blob.readUInt32BE(pos);
      const lo = blob.readUInt32BE(pos + 4);
      pos += 8;
      return hi * 0x100000000 + lo;
    };

    skipString(); // format id
    skipString(); // nonce

    let keyFields: number;
    if (certType.startsWith("ssh-ed25519")) keyFields = 1;
    else if (certType.startsWith("ecdsa-sha2-")) keyFields = 2;
    else if (certType.startsWith("ssh-rsa")) keyFields = 2;
    else if (certType.startsWith("ssh-dss")) keyFields = 4;
    else if (certType.startsWith("sk-ssh-ed25519")) keyFields = 2;
    else if (certType.startsWith("sk-ecdsa-sha2-")) keyFields = 3;
    else return 0;
    for (let i = 0; i < keyFields; i++) skipString();

    readUint64(); // serial
    pos += 4; // type
    skipString(); // key id
    skipString(); // valid principals
    readUint64(); // valid after
    return readUint64();
  } catch {
    return 0;
  }
}
