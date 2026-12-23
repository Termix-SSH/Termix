import type { IncomingMessage } from "node:http";
/**
 * The OIDC, GitHub and Google sign-in. start builds the provider's authorize
 * URL; callback turns the provider's answer into a verified identity. Core
 * finds or provisions the user and issues the session.
 */

import crypto from "node:crypto";
import {
  LoginMethodError,
  type PluginLoginRequest,
  type PluginVerifiedIdentity,
} from "../../plugins/sdk/backend.js";
import { getRequestBaseUrlWithForceHTTPS } from "../../utils/request-origin.js";
import type { FeatureContext } from "../types.js";
import {
  OIDCTokenFormatError,
  fetchWithOptions,
  extractOidcGroupsFromSources,
  generatePkceCodeChallenge,
  generatePkceCodeVerifier,
  getDesktopCallbackUrl,
  getNestedValue,
  parseOidcRoleMap,
  providerFetchOptions,
  resolveOidcMappedRoles,
  verifyOIDCToken,
} from "./oidc-protocol.js";
import {
  ENV_INSTANCE_ID,
  ENV_PROVIDER_ID,
  type ProviderStore,
} from "./providers.js";
import type { Profile } from "@node-saml/node-saml";
import {
  SAML_ACS_PATH,
  createSamlClient,
  samlUser,
  type SamlUser,
} from "./saml.js";
import type { OidcConfig, ResolvedProvider } from "./types.js";

export const METHOD_ID = "oidc";
/** Query parameter the app reads after a link finishes. */
/** kv key prefix for a person's last link result, read once by the settings screen. */
export const LINK_RESULT_PREFIX = "link-result:";
const CALLBACK_PATH = "/plugin-api/sso/callback";
/** The redirect URI identity providers were set up with before 2.9. */
const LEGACY_CALLBACK_PATH = "/users/oidc/callback";

const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_PREFIX = "state:";
/** A posted SAML answer, waiting for the browser's redirect to the callback. */
const SAML_RESPONSE_PREFIX = "saml-resp:";
const SAML_RESPONSE_TTL_MS = 2 * 60 * 1000;
/** Ties a web login's state to the browser that started it. */
const BINDING_COOKIE = "tmxp_sso_binding";

/** The express response behind a request, when core passed the real one. */
interface CookieResponse {
  cookie: (name: string, value: string, options: object) => unknown;
  clearCookie: (name: string, options: object) => unknown;
}

/** An error raised after the return address is known redirects there. */
class RedirectLoginError extends LoginMethodError {
  constructor(
    message: string,
    readonly returnTo: string,
    status = 400,
    code?: string,
  ) {
    super(message, status, code);
    this.name = "RedirectLoginError";
  }
}

/** The provider's answer: an OAuth code, or a stored SAML response. */
interface Answer {
  code?: string;
  samlResponse?: string;
}

interface PendingState {
  nonce: string;
  backendCallback: string;
  frontendOrigin: string;
  rememberMe: boolean;
  providerId: number | null;
  codeVerifier: string;
  /** sha256 of the binding cookie; null for app flows, which finish elsewhere. */
  bindingHash: string | null;
  /** Set when a signed in user links this login instead of signing in. */
  linkUserId?: string;
  createdAt: number;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function header(request: PluginLoginRequest, name: string): string {
  const value = request.headers[name];
  return typeof (Array.isArray(value) ? value[0] : value) === "string"
    ? String(Array.isArray(value) ? value[0] : value)
    : "";
}

export function redirectUriFor(
  baseUrl: string,
  provider: Pick<ResolvedProvider, "legacyCallback"> & {
    type?: ResolvedProvider["type"];
  },
): string {
  if (provider.type === "saml") return `${baseUrl}${SAML_ACS_PATH}`;
  return `${baseUrl}${provider.legacyCallback ? LEGACY_CALLBACK_PATH : CALLBACK_PATH}`;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function readCookie(request: PluginLoginRequest, name: string): string {
  for (const part of header(request, "cookie").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return "";
      }
    }
  }
  return "";
}

function responseOf(request: PluginLoginRequest): CookieResponse | null {
  const res = (request as { res?: Partial<CookieResponse> }).res;
  return typeof res?.cookie === "function" &&
    typeof res.clearCookie === "function"
    ? (res as CookieResponse)
    : null;
}

/**
 * Where a web login returns to: the page's own address when it is this
 * server (a proxy may hide the scheme), otherwise this server's root. Never
 * another site.
 */
export function webReturnTo(referer: string, baseUrl: string): string {
  const base = new URL(baseUrl);
  const root = `${base.origin}${base.pathname.replace(/\/$/, "")}/`;
  if (!referer) return root;
  try {
    const from = new URL(referer);
    if (
      (from.protocol === "https:" || from.protocol === "http:") &&
      from.host === base.host
    ) {
      return `${from.protocol}//${base.host}${base.pathname.replace(/\/$/, "")}/`;
    }
  } catch {
    // fall through to the root
  }
  return root;
}

/** The old callback redirects here, so the cookie always lives on this path. */
function bindingCookiePath(backendCallback: string): string {
  const path = new URL(backendCallback).pathname;
  const suffix =
    [LEGACY_CALLBACK_PATH, SAML_ACS_PATH].find((p) => path.endsWith(p)) ??
    CALLBACK_PATH;
  return `${path.slice(0, -suffix.length)}${CALLBACK_PATH}`;
}

export type SsoLogin = ReturnType<typeof createSsoLogin>;

export function createSsoLogin(ctx: FeatureContext, store: ProviderStore) {
  async function saveState(state: string, pending: PendingState) {
    // Drop anything abandoned so the store does not grow.
    const now = Date.now();
    for (const key of await ctx.kv.list()) {
      if (!key.startsWith(STATE_PREFIX)) continue;
      const entry = (await ctx.kv.get(key)) as PendingState | undefined;
      if (!entry || now - entry.createdAt > STATE_TTL_MS) {
        await ctx.kv.delete(key);
      }
    }
    await ctx.kv.set(`${STATE_PREFIX}${state}`, pending);
  }

  async function takeState(state: string): Promise<PendingState | null> {
    const key = `${STATE_PREFIX}${state}`;
    const entry = (await ctx.kv.get(key)) as PendingState | undefined;
    if (!entry) return null;
    await ctx.kv.delete(key);
    return Date.now() - entry.createdAt > STATE_TTL_MS ? null : entry;
  }

  /** Where the login returns to, and whether it finishes in this browser. */
  function frontendOriginFor(
    request: PluginLoginRequest,
    baseUrl: string,
  ): { returnTo: string; sameBrowser: boolean } {
    const { desktopCallbackPort, appCallbackUrl } = request.query;
    if (desktopCallbackPort !== undefined && desktopCallbackPort !== "") {
      const url = getDesktopCallbackUrl(desktopCallbackPort);
      if (!url) {
        throw new LoginMethodError("Invalid desktop callback port", 400);
      }
      return { returnTo: url, sameBrowser: false };
    }
    if (typeof appCallbackUrl === "string" && appCallbackUrl) {
      let callbackUrl: URL;
      try {
        callbackUrl = new URL(appCallbackUrl);
      } catch {
        throw new LoginMethodError("Invalid app callback URL", 400);
      }
      if (callbackUrl.protocol !== "termix-mobile:") {
        throw new LoginMethodError("Unsupported app callback URL", 400);
      }
      return { returnTo: callbackUrl.toString(), sameBrowser: false };
    }
    return {
      returnTo: webReturnTo(header(request, "referer"), baseUrl),
      sameBrowser: true,
    };
  }

  async function start(
    request: PluginLoginRequest,
    instanceId: string | null,
    options: { linkUserId?: string; returnTo?: string } = {},
  ): Promise<{ redirectUrl: string }> {
    const requested =
      instanceId ??
      (typeof request.query.providerId === "string"
        ? request.query.providerId
        : null);
    const rowId =
      requested && requested !== ENV_INSTANCE_ID
        ? Number.parseInt(requested, 10)
        : null;
    if (rowId !== null && !Number.isInteger(rowId)) {
      throw new LoginMethodError("OIDC not configured", 404);
    }
    const provider = await store.resolve(rowId);
    if (!provider) throw new LoginMethodError("OIDC not configured", 404);

    const baseUrl = getRequestBaseUrlWithForceHTTPS(
      request as unknown as IncomingMessage,
    );
    const backendCallback = redirectUriFor(baseUrl, provider);
    const { returnTo: frontendOrigin, sameBrowser } = options.returnTo
      ? { returnTo: options.returnTo, sameBrowser: true }
      : frontendOriginFor(request, baseUrl);
    const state = crypto.randomUUID();
    const nonce = crypto.randomUUID();
    const codeVerifier = generatePkceCodeVerifier();

    // The desktop and mobile apps start here but sign in through the system
    // browser, which never sees this cookie, so only web logins are bound.
    let bindingHash: string | null = null;
    const response = sameBrowser ? responseOf(request) : null;
    if (response) {
      const binding = crypto.randomBytes(32).toString("base64url");
      bindingHash = sha256(binding);
      response.cookie(BINDING_COOKIE, binding, {
        httpOnly: true,
        sameSite: "lax",
        secure: baseUrl.startsWith("https:"),
        path: bindingCookiePath(backendCallback),
        maxAge: STATE_TTL_MS,
      });
    } else if (sameBrowser) {
      ctx.log.warn("SSO login started without a response to bind it to");
    }
    if (options.linkUserId && !bindingHash) {
      throw new LoginMethodError("SSO linking needs a browser", 400);
    }

    await saveState(state, {
      nonce,
      backendCallback,
      frontendOrigin,
      rememberMe: String(request.query.rememberMe) === "true",
      providerId: provider.rowId,
      codeVerifier,
      bindingHash,
      ...(options.linkUserId ? { linkUserId: options.linkUserId } : {}),
      createdAt: Date.now(),
    });

    if (provider.type === "saml") {
      const saml = await createSamlClient(ctx, provider.config, baseUrl);
      return { redirectUrl: await saml.getAuthorizeUrlAsync(state, {}) };
    }

    const authUrl = new URL(provider.config.authorization_url);
    authUrl.searchParams.set("client_id", provider.config.client_id);
    authUrl.searchParams.set("redirect_uri", backendCallback);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", provider.config.scopes);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("nonce", nonce);
    authUrl.searchParams.set(
      "code_challenge",
      generatePkceCodeChallenge(codeVerifier),
    );
    authUrl.searchParams.set("code_challenge_method", "S256");
    return { redirectUrl: authUrl.toString() };
  }

  async function exchangeCode(
    config: OidcConfig,
    code: string,
    pending: PendingState,
  ): Promise<Record<string, unknown>> {
    const response = await fetchWithOptions(config.token_url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: config.client_id,
        client_secret: config.client_secret,
        code,
        redirect_uri: pending.backendCallback,
        code_verifier: pending.codeVerifier,
      }),
      ...providerFetchOptions(config),
    });
    if (!response.ok) {
      ctx.log.error(
        "Token exchange failed",
        new Error(`HTTP ${response.status}: ${await response.text()}`),
      );
      throw new LoginMethodError("Failed to exchange authorization code", 400);
    }
    return (await response.json()) as Record<string, unknown>;
  }

  /** The identity provider name a login method instance signs in as. */
  function providerKeyOf(instanceId: string): string {
    return instanceId === ENV_INSTANCE_ID ? ENV_PROVIDER_ID : instanceId;
  }

  function providerKey(provider: ResolvedProvider): string {
    return provider.rowId === null ? ENV_PROVIDER_ID : String(provider.rowId);
  }

  async function githubIdentity(
    provider: ResolvedProvider,
    code: string,
    pending: PendingState,
  ): Promise<PluginVerifiedIdentity> {
    const tokenData = await exchangeCode(provider.config, code, pending);
    const fetchOptions = providerFetchOptions(provider.config);
    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: "application/json",
      "User-Agent": "Termix",
    };
    const userInfoResponse = await fetchWithOptions(
      "https://api.github.com/user",
      {
        headers,
        ...fetchOptions,
      },
    );
    if (!userInfoResponse.ok) {
      throw new LoginMethodError("Failed to get GitHub user information", 400);
    }
    const userInfo = (await userInfoResponse.json()) as Record<string, unknown>;

    const emailResponse = await fetchWithOptions(
      "https://api.github.com/user/emails",
      {
        headers,
        ...fetchOptions,
      },
    );
    if (emailResponse.ok) {
      const emails = (await emailResponse.json()) as Array<{
        email: string;
        primary: boolean;
        verified: boolean;
      }>;
      const primary = emails.find((e) => e.primary && e.verified);
      if (primary) userInfo.email = primary.email;
    }

    const subject = String(userInfo.id ?? userInfo.login);
    const legacyIdentifier = `github:${provider.rowId}:${subject}`;
    return {
      kind: "external",
      provider: providerKey(provider),
      subject,
      email: (userInfo.email as string | undefined) ?? null,
      name: ((userInfo.name || userInfo.login) as string) || legacyIdentifier,
      allowedUsers: provider.config.allowed_users ?? null,
      legacy: { identifier: legacyIdentifier, providerRowId: provider.rowId },
      returnTo: pending.frontendOrigin,
      rememberMe: pending.rememberMe,
    };
  }

  async function fetchUserInfo(
    config: OidcConfig,
    accessToken: unknown,
    userInfo: Record<string, unknown> | null,
    claimSources: Record<string, unknown>[],
  ): Promise<Record<string, unknown> | null> {
    const fetchOptions = providerFetchOptions(config);
    const issuer = config.issuer_url.endsWith("/")
      ? config.issuer_url.slice(0, -1)
      : config.issuer_url;
    const base = issuer.replace(/\/application\/o\/[^/]+$/, "");
    const urls: string[] = [];

    try {
      const discovery = await fetchWithOptions(
        `${issuer}/.well-known/openid-configuration`,
        fetchOptions,
      );
      if (discovery.ok) {
        const document = (await discovery.json()) as Record<string, unknown>;
        if (typeof document.userinfo_endpoint === "string") {
          urls.push(document.userinfo_endpoint);
        }
      }
    } catch (error) {
      ctx.log.warn(`OIDC discovery failed: ${String(error)}`);
    }

    if (config.userinfo_url) urls.unshift(config.userinfo_url);
    urls.push(
      `${base}/userinfo/`,
      `${base}/userinfo`,
      `${issuer}/userinfo/`,
      `${issuer}/userinfo`,
      `${base}/oauth2/userinfo/`,
      `${base}/oauth2/userinfo`,
      `${issuer}/oauth2/userinfo/`,
      `${issuer}/oauth2/userinfo`,
    );

    if (!accessToken) return userInfo;
    for (const url of urls) {
      try {
        const response = await fetchWithOptions(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
          ...fetchOptions,
        });
        if (response.ok) {
          const fetched = (await response.json()) as Record<string, unknown>;
          // Userinfo for someone other than the id token's subject is a
          // token substitution, not a sparse answer.
          if (
            userInfo?.sub !== undefined &&
            fetched.sub !== undefined &&
            String(fetched.sub) !== String(userInfo.sub)
          ) {
            throw new LoginMethodError("Userinfo subject mismatch", 401);
          }
          claimSources.push(fetched);
          return { ...userInfo, ...fetched };
        }
        ctx.log.warn(`Userinfo endpoint ${url} answered ${response.status}`);
      } catch (error) {
        if (error instanceof LoginMethodError) throw error;
        ctx.log.warn(`Userinfo endpoint ${url} failed: ${String(error)}`);
      }
    }
    return userInfo;
  }

  async function oidcIdentity(
    provider: ResolvedProvider,
    code: string,
    pending: PendingState,
  ): Promise<PluginVerifiedIdentity> {
    const { config } = provider;
    const tokenData = await exchangeCode(config, code, pending);

    let userInfo: Record<string, unknown> | null = null;
    const claimSources: Record<string, unknown>[] = [];

    if (typeof tokenData.id_token === "string") {
      try {
        userInfo = await verifyOIDCToken(
          tokenData.id_token,
          config.issuer_url,
          config.client_id,
          config.ca_cert,
        );
        if (userInfo.nonce !== pending.nonce) {
          ctx.log.warn("OIDC ID token nonce mismatch");
          throw new LoginMethodError("Invalid OIDC token nonce", 401);
        }
        claimSources.push(userInfo);
      } catch (error) {
        // A token that is not a JWS carries no claims we could trust; fall
        // through to userinfo. Signature and claim failures still reject.
        if (!(error instanceof OIDCTokenFormatError)) throw error;
        userInfo = null;
        ctx.log.warn(
          `OIDC ID token cannot be verified, using userinfo: ${error.message}`,
        );
      }
    }

    userInfo = await fetchUserInfo(
      config,
      tokenData.access_token,
      userInfo,
      claimSources,
    );
    if (!userInfo) {
      throw new LoginMethodError("Failed to get user information", 400);
    }

    const identifier = (getNestedValue(userInfo, config.identifier_path) ||
      userInfo[config.identifier_path] ||
      userInfo.sub ||
      userInfo.email ||
      userInfo.preferred_username) as string;
    // This becomes the Termix username, so a login name beats a full name.
    const name = (getNestedValue(userInfo, config.name_path) ||
      userInfo[config.name_path] ||
      userInfo.preferred_username ||
      userInfo.name ||
      userInfo.given_name ||
      identifier) as string;
    if (!identifier) {
      throw new LoginMethodError(
        `User identifier not found at path: ${config.identifier_path}. Available fields: ${Object.keys(userInfo).join(", ")}`,
        400,
      );
    }

    const groups = extractOidcGroupsFromSources(
      claimSources,
      config.group_claim,
    );
    const isAdmin = config.admin_group
      ? groups.includes(config.admin_group)
      : undefined;

    let roles: { desired: string[]; managed: string[] } | undefined;
    const roleMap = parseOidcRoleMap(
      config.role_map ?? process.env.OIDC_ROLE_MAP,
    );
    if (roleMap.size > 0) {
      const { desired, managed } = resolveOidcMappedRoles(groups, roleMap);
      roles = { desired: [...desired], managed: [...managed] };
    }

    return {
      kind: "external",
      provider: providerKey(provider),
      subject: String(identifier),
      // An address the provider says it has not verified does not count
      // toward the allowed list.
      email:
        userInfo.email_verified === false || userInfo.email_verified === "false"
          ? null
          : ((userInfo.email as string | undefined) ?? null),
      name,
      groups,
      isAdmin,
      allowedUsers: config.allowed_users ?? null,
      roles,
      logoutClaims: {
        providerId: provider.rowId,
        sub: typeof userInfo.sub === "string" ? userInfo.sub : null,
        sid: typeof userInfo.sid === "string" ? userInfo.sid : null,
      },
      legacy: { identifier: String(identifier), providerRowId: provider.rowId },
      returnTo: pending.frontendOrigin,
      rememberMe: pending.rememberMe,
    };
  }

  function assertSameBrowser(
    request: PluginLoginRequest,
    pending: PendingState,
  ) {
    if (!pending.bindingHash) return;
    const binding = readCookie(request, BINDING_COOKIE);
    const given = Buffer.from(binding ? sha256(binding) : "");
    const expected = Buffer.from(pending.bindingHash);
    responseOf(request)?.clearCookie(BINDING_COOKIE, {
      path: bindingCookiePath(pending.backendCallback),
    });
    if (
      given.length !== expected.length ||
      !crypto.timingSafeEqual(given, expected)
    ) {
      ctx.log.warn("SSO callback came from a browser that did not start it");
      throw new RedirectLoginError(
        "Login was started in another browser",
        pending.frontendOrigin,
        400,
      );
    }
  }

  async function samlIdentity(
    provider: ResolvedProvider,
    samlResponse: string,
    pending: PendingState,
  ): Promise<PluginVerifiedIdentity> {
    const { config } = provider;
    const baseUrl = pending.backendCallback.slice(0, -SAML_ACS_PATH.length);
    const saml = await createSamlClient(ctx, config, baseUrl);
    let profile: Profile | null;
    try {
      ({ profile } = await saml.validatePostResponseAsync({
        SAMLResponse: samlResponse,
      }));
    } catch (error) {
      ctx.log.warn(
        `SAML answer refused: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new LoginMethodError("SAML authentication failed", 401);
    }
    if (!profile) throw new LoginMethodError("SAML authentication failed", 401);
    let user: SamlUser;
    try {
      user = samlUser(profile, config);
    } catch (error) {
      throw new LoginMethodError(
        error instanceof Error ? error.message : String(error),
        400,
      );
    }
    const isAdmin = config.admin_group
      ? user.groups.includes(config.admin_group)
      : undefined;
    let roles: { desired: string[]; managed: string[] } | undefined;
    const roleMap = parseOidcRoleMap(
      config.role_map ?? process.env.OIDC_ROLE_MAP,
    );
    if (roleMap.size > 0) {
      const { desired, managed } = resolveOidcMappedRoles(user.groups, roleMap);
      roles = { desired: [...desired], managed: [...managed] };
    }
    return {
      kind: "external",
      provider: providerKey(provider),
      subject: user.subject,
      email: user.email,
      name: user.name,
      groups: user.groups,
      isAdmin,
      allowedUsers: config.allowed_users ?? null,
      roles,
      legacy: { identifier: user.subject, providerRowId: provider.rowId },
      returnTo: pending.frontendOrigin,
      rememberMe: pending.rememberMe,
    };
  }

  function identityFrom(
    provider: ResolvedProvider,
    answer: Answer,
    pending: PendingState,
  ) {
    if (provider.type === "saml") {
      if (!answer.samlResponse) {
        throw new LoginMethodError("SAML response is required", 400);
      }
      return samlIdentity(provider, answer.samlResponse, pending);
    }
    if (!answer.code) throw new LoginMethodError("Code is required", 400);
    // GitHub does not issue OIDC id_tokens; it has its own token exchange.
    return provider.type === "github"
      ? githubIdentity(provider, answer.code, pending)
      : oidcIdentity(provider, answer.code, pending);
  }

  /** Keeps a posted SAML answer for the redirect that follows. */
  async function stashSamlResponse(
    relayState: unknown,
    samlResponse: unknown,
  ): Promise<string | null> {
    if (!nonEmpty(relayState) || !nonEmpty(samlResponse)) return null;
    if (samlResponse.length > 512 * 1024) return null;
    const pending = (await ctx.kv.get(`${STATE_PREFIX}${relayState}`)) as
      PendingState | undefined;
    if (!pending || Date.now() - pending.createdAt > STATE_TTL_MS) return null;
    const token = crypto.randomBytes(24).toString("base64url");
    await ctx.kv.set(`${SAML_RESPONSE_PREFIX}${token}`, {
      response: samlResponse,
      state: relayState,
      createdAt: Date.now(),
    });
    return token;
  }

  /** The request's answer, taking a stashed SAML response out of kv. */
  async function readAnswer(
    source: Record<string, unknown>,
    state: string,
  ): Promise<Answer> {
    const { code, saml } = source;
    if (!nonEmpty(saml)) return nonEmpty(code) ? { code } : {};
    const key = `${SAML_RESPONSE_PREFIX}${saml}`;
    const entry = (await ctx.kv.get(key)) as {
      response: string;
      state: string;
      createdAt: number;
    } | null;
    if (!entry) return {};
    await ctx.kv.delete(key);
    if (
      entry.state !== state ||
      Date.now() - entry.createdAt > SAML_RESPONSE_TTL_MS
    ) {
      return {};
    }
    return { samlResponse: entry.response };
  }

  function readSource(request: PluginLoginRequest) {
    const source = {
      ...request.query,
      ...(request.body ?? {}),
    } as Record<string, unknown>;
    const { state } = source;
    if (
      !nonEmpty(state) ||
      (!nonEmpty(source.code) && !nonEmpty(source.saml))
    ) {
      throw new LoginMethodError("Code and state are required", 400);
    }
    return { source, state };
  }

  /** Whether this callback finishes a link instead of a sign in. */
  async function isLink(state: unknown): Promise<boolean> {
    if (!nonEmpty(state)) return false;
    const entry = (await ctx.kv.get(`${STATE_PREFIX}${state}`)) as
      PendingState | undefined;
    return !!entry?.linkUserId;
  }

  /** Ties the provider's answer to the user who started it. Returns the page to go back to. */
  async function finishLink(request: PluginLoginRequest): Promise<string> {
    const { source, state } = readSource(request);
    const answer = await readAnswer(source, state);
    const pending = await takeState(state);
    if (!pending?.linkUserId) {
      throw new LoginMethodError("Invalid state parameter", 400);
    }
    // The settings screen reads the result the next time it loads.
    const back = async (outcome: string) => {
      await ctx.kv.set(`${LINK_RESULT_PREFIX}${pending.linkUserId}`, outcome);
      return new URL(pending.frontendOrigin).toString();
    };
    try {
      assertSameBrowser(request, pending);
      const provider = await store.resolve(pending.providerId);
      if (!provider) throw new LoginMethodError("OIDC not configured", 500);
      const identity = await identityFrom(provider, answer, pending);
      if (identity.kind !== "external") {
        throw new LoginMethodError("Unexpected SSO identity", 500);
      }
      await ctx.auth.identities.link(pending.linkUserId, {
        provider: identity.provider,
        subject: identity.subject,
        email: identity.email ?? null,
      });
      return await back("linked");
    } catch (error) {
      const refused = (error as { code?: unknown }).code;
      if (typeof refused === "string" && refused) return await back(refused);
      ctx.log.warn(
        `Could not link an SSO identity: ${error instanceof Error ? error.message : String(error)}`,
      );
      return await back("failed");
    }
  }

  /**
   * The provider's callback. Throws RedirectLoginError once the return
   * address is known, and a plain LoginMethodError (answered as JSON) before.
   */
  async function callback(
    request: PluginLoginRequest,
  ): Promise<PluginVerifiedIdentity> {
    const { source, state } = readSource(request);
    const answer = await readAnswer(source, state);
    const pending = await takeState(state);
    if (!pending) throw new LoginMethodError("Invalid state parameter", 400);
    assertSameBrowser(request, pending);

    try {
      const provider = await store.resolve(pending.providerId);
      if (!provider) throw new LoginMethodError("OIDC not configured", 500);
      return await identityFrom(provider, answer, pending);
    } catch (error) {
      if (error instanceof LoginMethodError) {
        throw new RedirectLoginError(
          error.message,
          pending.frontendOrigin,
          error.status,
          error.code,
        );
      }
      ctx.log.error(
        "OIDC callback failed",
        error instanceof Error ? error : new Error(String(error)),
      );
      throw new RedirectLoginError(
        "OIDC authentication failed",
        pending.frontendOrigin,
        500,
      );
    }
  }

  return {
    start,
    callback,
    isLink,
    finishLink,
    providerKeyOf,
    stashSamlResponse,
  };
}
