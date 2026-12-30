/**
 * Turns what a provider answered into a verified identity: an OAuth code at
 * an OpenID Connect provider or GitHub, or a signed SAML response.
 */

import {
  LoginMethodError,
  type PluginVerifiedIdentity,
} from "../../plugins/sdk/backend.js";
import type { SignInPicture } from "../../auth/types.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureContext } from "../types.js";
import type { Profile } from "@node-saml/node-saml";
import {
  OIDCTokenFormatError,
  extractOidcGroupsFromSources,
  fetchWithOptions,
  getNestedValue,
  providerFetchOptions,
  roleSyncFor,
  verifyOIDCToken,
} from "./oidc-protocol.js";
import { pictureLoader } from "./picture.js";
import { ENV_PROVIDER_ID } from "./providers.js";
import { SAML_ACS_PATH } from "./callback-paths.js";
import { createSamlClient, samlUser, type SamlUser } from "./saml.js";
import type { OidcConfig, ResolvedProvider } from "./types.js";

/** What a sign in here hands to core, with the picture the provider names. */
type SsoIdentity = PluginVerifiedIdentity & SignInPicture;

/** The provider's answer: an OAuth code, or a stored SAML response. */
export interface Answer {
  code?: string;
  samlResponse?: string;
}

/** What a started login has to find again in the provider's answer. */
export interface PendingLogin {
  nonce: string;
  codeVerifier: string;
  backendCallback: string;
  frontendOrigin: string;
  rememberMe: boolean;
}

function providerKey(provider: ResolvedProvider): string {
  return provider.rowId === null ? ENV_PROVIDER_ID : String(provider.rowId);
}

async function exchangeCode(
  ctx: FeatureContext,
  config: OidcConfig,
  code: string,
  pending: PendingLogin,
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

async function githubIdentity(
  ctx: FeatureContext,
  provider: ResolvedProvider,
  code: string,
  pending: PendingLogin,
): Promise<SsoIdentity> {
  const tokenData = await exchangeCode(ctx, provider.config, code, pending);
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
    picture: pictureLoader(
      userInfo.avatar_url,
      provider.config,
      tokenData.access_token,
    ),
    returnTo: pending.frontendOrigin,
    rememberMe: pending.rememberMe,
  };
}

async function fetchUserInfo(
  ctx: FeatureContext,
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
  ctx: FeatureContext,
  provider: ResolvedProvider,
  code: string,
  pending: PendingLogin,
): Promise<SsoIdentity> {
  const { config } = provider;
  const tokenData = await exchangeCode(ctx, config, code, pending);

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
    ctx,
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

  const groups = extractOidcGroupsFromSources(claimSources, config.group_claim);
  const isAdmin = config.admin_group
    ? groups.includes(config.admin_group)
    : undefined;

  const roles = roleSyncFor(groups, config.role_map);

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
    picture: pictureLoader(userInfo.picture, config, tokenData.access_token),
    returnTo: pending.frontendOrigin,
    rememberMe: pending.rememberMe,
  };
}

async function samlIdentity(
  ctx: FeatureContext,
  provider: ResolvedProvider,
  samlResponse: string,
  pending: PendingLogin,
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
    ctx.log.warn(`SAML answer refused: ${getErrorMessage(error)}`);
    throw new LoginMethodError("SAML authentication failed", 401);
  }
  if (!profile) throw new LoginMethodError("SAML authentication failed", 401);
  let user: SamlUser;
  try {
    user = samlUser(profile, config);
  } catch (error) {
    throw new LoginMethodError(getErrorMessage(error), 400);
  }
  const isAdmin = config.admin_group
    ? user.groups.includes(config.admin_group)
    : undefined;
  const roles = roleSyncFor(user.groups, config.role_map);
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

export function identityFrom(
  ctx: FeatureContext,
  provider: ResolvedProvider,
  answer: Answer,
  pending: PendingLogin,
): Promise<SsoIdentity> {
  if (provider.type === "saml") {
    if (!answer.samlResponse) {
      throw new LoginMethodError("SAML response is required", 400);
    }
    return samlIdentity(ctx, provider, answer.samlResponse, pending);
  }
  if (!answer.code) throw new LoginMethodError("Code is required", 400);
  // GitHub does not issue OIDC id_tokens; it has its own token exchange.
  return provider.type === "github"
    ? githubIdentity(ctx, provider, answer.code, pending)
    : oidcIdentity(ctx, provider, answer.code, pending);
}
