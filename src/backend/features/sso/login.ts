/**
 * The OIDC, GitHub, Google and SAML sign-in. start builds the provider's
 * authorize URL; callback turns the provider's answer into a verified
 * identity. Core finds or provisions the user and issues the session.
 */

import type { IncomingMessage } from "node:http";
import crypto from "node:crypto";
import {
  LoginMethodError,
  type PluginLoginRequest,
  type PluginVerifiedIdentity,
} from "../../plugins/sdk/backend.js";
import { getRequestBaseUrlWithForceHTTPS } from "../../http/request-origin.js";
import { syncProfilePicture } from "../../auth/profile-picture.js";
import { getErrorMessage } from "../../utils/error-message.js";
import type { FeatureContext } from "../types.js";
import {
  bindBrowser,
  isSameBrowser,
  loginReturnFor,
  webReturnTo,
} from "./browser-binding.js";
import {
  CALLBACK_PATH,
  LEGACY_CALLBACK_PATH,
  SAML_ACS_PATH,
} from "./callback-paths.js";
import { identityFrom, type PendingLogin } from "./identity.js";
import {
  generatePkceCodeChallenge,
  generatePkceCodeVerifier,
} from "./oidc-protocol.js";
import { createPendingStore } from "./pending-store.js";
import {
  ENV_INSTANCE_ID,
  ENV_PROVIDER_ID,
  type ProviderStore,
} from "./providers.js";
import { createSamlClient } from "./saml.js";
import { createSamlAnswers } from "./saml-answers.js";
import type { ResolvedProvider } from "./types.js";
import { isNonEmptyString } from "../../utils/values.js";

export const METHOD_ID = "oidc";
/** kv key prefix for a person's last link result, read once by the settings screen. */
export const LINK_RESULT_PREFIX = "link-result:";
const STATE_TTL_MS = 10 * 60 * 1000;
const STATE_PREFIX = "state:";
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

interface PendingState extends PendingLogin {
  providerId: number | null;
  /** sha256 of the binding cookie; null for app flows, which finish elsewhere. */
  bindingHash: string | null;
  /** Set when a signed in user links this login instead of signing in. */
  linkUserId?: string;
  createdAt: number;
}

/** What the provider sent the browser back with. */
function readSource(request: PluginLoginRequest) {
  const source: Record<string, unknown> = {
    ...request.query,
    ...(request.body ?? {}),
  };
  const { state } = source;
  if (
    !isNonEmptyString(state) ||
    ![source.code, source.saml, source.error].some(isNonEmptyString)
  ) {
    throw new LoginMethodError("Code and state are required", 400);
  }
  return { source, state };
}

/** The provider said no, or the person pressed cancel there. */
function assertNotRefused(source: Record<string, unknown>): void {
  if (!isNonEmptyString(source.error)) return;
  throw new LoginMethodError(
    `The provider answered ${source.error.slice(0, 80)}`,
    400,
  );
}

function authorizeUrl(
  { config }: ResolvedProvider,
  state: string,
  pending: PendingLogin,
): string {
  const url = new URL(config.authorization_url);
  url.searchParams.set("client_id", config.client_id);
  url.searchParams.set("redirect_uri", pending.backendCallback);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scopes);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", pending.nonce);
  url.searchParams.set(
    "code_challenge",
    generatePkceCodeChallenge(pending.codeVerifier),
  );
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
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

export type SsoLogin = ReturnType<typeof createSsoLogin>;

export function createSsoLogin(ctx: FeatureContext, store: ProviderStore) {
  const states = createPendingStore(ctx, STATE_PREFIX, STATE_TTL_MS);
  const answers = createSamlAnswers(ctx);

  async function peekState(state: unknown): Promise<PendingState | null> {
    if (!isNonEmptyString(state)) return null;
    const entry = (await ctx.kv.get(`${STATE_PREFIX}${state}`)) as
      PendingState | undefined;
    return entry && Date.now() - entry.createdAt <= STATE_TTL_MS ? entry : null;
  }

  async function takeState(state: string): Promise<PendingState | null> {
    const entry = await peekState(state);
    await ctx.kv.delete(`${STATE_PREFIX}${state}`);
    return entry;
  }

  function assertSameBrowser(
    request: PluginLoginRequest,
    pending: PendingState,
  ): void {
    if (isSameBrowser(request, pending)) return;
    ctx.log.warn("SSO callback came from a browser that did not start it");
    throw new LoginMethodError("Login was started in another browser", 400);
  }

  async function verifiedIdentity(
    request: PluginLoginRequest,
    source: Record<string, unknown>,
    state: string,
    pending: PendingState,
  ) {
    const answer = await answers.read(source, state);
    assertSameBrowser(request, pending);
    assertNotRefused(source);
    const provider = await store.resolve(pending.providerId);
    if (!provider) throw new LoginMethodError("OIDC not configured", 500);
    return identityFrom(ctx, provider, answer, pending);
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
    const { returnTo, sameBrowser } = options.returnTo
      ? { returnTo: options.returnTo, sameBrowser: true }
      : loginReturnFor(request, baseUrl);
    const state = crypto.randomUUID();

    // The desktop and mobile apps start here but sign in through the system
    // browser, which never sees this cookie, so only web logins are bound.
    const bindingHash = sameBrowser
      ? bindBrowser(request, backendCallback, STATE_TTL_MS)
      : null;
    if (sameBrowser && !bindingHash) {
      ctx.log.warn("SSO login started without a response to bind it to");
    }
    if (options.linkUserId && !bindingHash) {
      throw new LoginMethodError("SSO linking needs a browser", 400);
    }

    const pending: PendingState = {
      nonce: crypto.randomUUID(),
      backendCallback,
      frontendOrigin: returnTo,
      rememberMe: String(request.query.rememberMe) === "true",
      providerId: provider.rowId,
      codeVerifier: generatePkceCodeVerifier(),
      bindingHash,
      ...(options.linkUserId ? { linkUserId: options.linkUserId } : {}),
      createdAt: Date.now(),
    };
    await states.add(state, { ...pending });

    if (provider.type === "saml") {
      const saml = await createSamlClient(ctx, provider.config, baseUrl);
      return { redirectUrl: await saml.getAuthorizeUrlAsync(state, {}) };
    }
    return { redirectUrl: authorizeUrl(provider, state, pending) };
  }

  /** The identity provider name a login method instance signs in as. */
  function providerKeyOf(instanceId: string): string {
    return instanceId === ENV_INSTANCE_ID ? ENV_PROVIDER_ID : instanceId;
  }

  /** Keeps a posted SAML answer for the redirect that follows. */
  async function stashSamlResponse(
    relayState: unknown,
    samlResponse: unknown,
  ): Promise<string | null> {
    const pending = await peekState(relayState);
    if (!pending) return null;
    const provider = await store.resolve(pending.providerId);
    if (provider?.type !== "saml") return null;
    return answers.keep(String(relayState), samlResponse);
  }

  /** Whether this callback finishes a link instead of a sign in. */
  async function isLink(state: unknown): Promise<boolean> {
    return !!(await peekState(state))?.linkUserId;
  }

  /** Ties the provider's answer to the user who started it. Returns the page to go back to. */
  async function finishLink(request: PluginLoginRequest): Promise<string> {
    const { source, state } = readSource(request);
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
      const identity = await verifiedIdentity(request, source, state, pending);
      if (identity.kind !== "external") {
        throw new LoginMethodError("Unexpected SSO identity", 500);
      }
      await ctx.auth.identities.link(pending.linkUserId, {
        provider: identity.provider,
        subject: identity.subject,
        email: identity.email ?? null,
      });
      if (identity.picture !== undefined) {
        void syncProfilePicture(
          pending.linkUserId,
          identity.provider,
          identity.picture,
        );
      }
      return await back("linked");
    } catch (error) {
      const refused = (error as { code?: unknown }).code;
      if (typeof refused === "string" && refused) return await back(refused);
      ctx.log.warn(`Could not link an SSO identity: ${getErrorMessage(error)}`);
      return await back("failed");
    }
  }

  /**
   * The provider's callback. Every failure goes back to a page as a
   * RedirectLoginError, except a request that is no callback at all.
   */
  async function callback(
    request: PluginLoginRequest,
  ): Promise<PluginVerifiedIdentity> {
    const { source, state } = readSource(request);
    const pending = await takeState(state);
    if (!pending) {
      // Took too long, or the page was loaded a second time.
      const baseUrl = getRequestBaseUrlWithForceHTTPS(
        request as unknown as IncomingMessage,
      );
      throw new RedirectLoginError(
        "Invalid state parameter",
        webReturnTo("", baseUrl),
      );
    }

    try {
      return await verifiedIdentity(request, source, state, pending);
    } catch (error) {
      if (error instanceof LoginMethodError) {
        throw new RedirectLoginError(
          error.message,
          pending.frontendOrigin,
          error.status,
          error.code,
        );
      }
      ctx.log.error("OIDC callback failed", error);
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
