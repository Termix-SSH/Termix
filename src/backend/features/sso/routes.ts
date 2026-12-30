import crypto from "node:crypto";
import type { Request, Response, Router } from "express";
import { LoginMethodError } from "../../plugins/sdk/backend.js";
import { getRequestBaseUrlWithForceHTTPS } from "../../http/request-origin.js";
import type { FeatureContext } from "../types.js";
import { validateLogoutToken } from "./oidc-protocol.js";
import { type ProviderStore } from "./providers.js";
import { webReturnTo } from "./browser-binding.js";
import { CALLBACK_PATH } from "./callback-paths.js";
import { LINK_RESULT_PREFIX, METHOD_ID, type SsoLogin } from "./login.js";

/** A one time link start, opened in a browser tab that has the login. */
const LINK_GO_PREFIX = "link-go:";
const LINK_GO_TTL_MS = 2 * 60 * 1000;
import { samlMetadata } from "./saml.js";

import { logAndFail } from "../shared/responses.js";
import { createPendingStore } from "./pending-store.js";
import { registerProviderRoutes } from "./provider-routes.js";
import { ExpiringMap } from "../../utils/expiring-map.js";

export const PUBLIC_PATHS = [
  "/start",
  "/callback",
  "/backchannel-logout",
  "/config",
  "/saml/acs",
  "/saml/metadata",
];

const LOGOUT_JTI_TTL_MS = 5 * 60 * 1000;
export function registerSsoRoutes(
  router: Router,
  ctx: FeatureContext,
  store: ProviderStore,
  login: SsoLogin,
): void {
  // Replayed logout tokens are answered but not acted on twice.
  const linkStarts = createPendingStore(ctx, LINK_GO_PREFIX, LINK_GO_TTL_MS);
  const seenLogoutJti = new ExpiringMap<true>(LOGOUT_JTI_TTL_MS);

  /**
   * @openapi
   * /plugin-api/sso/start:
   *   get:
   *     summary: Start an SSO login in the browser
   *     description: Public. Sends the browser straight to the provider, so a link can start a login. The provider is picked by the provider query parameter, or the default one.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: query
   *         name: provider
   *         schema:
   *           type: string
   *     responses:
   *       302:
   *         description: Redirect to the identity provider.
   *       404:
   *         description: SSO is not configured.
   */
  router.get("/start", async (req: Request, res: Response) => {
    try {
      const instance =
        typeof req.query.provider === "string" ? req.query.provider : null;
      const { redirectUrl } = await login.start(req as never, instance);
      res.redirect(redirectUrl);
    } catch (error) {
      if (error instanceof LoginMethodError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      logAndFail(ctx, res, "Failed to start SSO login", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/callback:
   *   get:
   *     summary: SSO callback
   *     description: Public. The redirect URI to register with an identity provider. Exchanges the code and redirects back to the app with a session, a second-factor step or an error.
   *     tags:
   *       - SSO
   *     responses:
   *       302:
   *         description: Back to the app.
   *   post:
   *     summary: SSO callback (form post)
   *     description: Same as the GET form, for providers that post their answer.
   *     tags:
   *       - SSO
   *     responses:
   *       302:
   *         description: Back to the app.
   */
  const callback = async (req: Request, res: Response) => {
    const state = req.query.state ?? req.body?.state;
    if (await login.isLink(state)) {
      try {
        res.redirect(await login.finishLink(req as never));
      } catch (error) {
        if (error instanceof LoginMethodError) {
          res.status(error.status).json({ error: error.message });
          return;
        }
        logAndFail(ctx, res, "Failed to link SSO", error);
      }
      return;
    }
    return ctx.auth.completeRedirectLogin(METHOD_ID, req, res);
  };
  router.get("/callback", callback);
  router.post("/callback", callback);

  /**
   * @openapi
   * /plugin-api/sso/saml/acs:
   *   post:
   *     summary: SAML assertion consumer service
   *     description: Public. The ACS URL to register with a SAML identity provider (HTTP-POST binding). Keeps the answer for a moment and sends the browser on to the callback, where the login is checked and finished. Only answers to a login Termix started are taken.
   *     tags:
   *       - SSO
   *     requestBody:
   *       content:
   *         application/x-www-form-urlencoded:
   *           schema:
   *             type: object
   *             properties:
   *               SAMLResponse:
   *                 type: string
   *               RelayState:
   *                 type: string
   *     responses:
   *       303:
   *         description: On to the callback, or to the login page when no login is waiting for this answer.
   */
  router.post("/saml/acs", async (req: Request, res: Response) => {
    try {
      const relayState = req.body?.RelayState;
      const token = await login.stashSamlResponse(
        relayState,
        req.body?.SAMLResponse,
      );
      const baseUrl = getRequestBaseUrlWithForceHTTPS(req);
      if (!token) {
        // Opened from the provider's own page, or it took too long.
        ctx.log.warn("A SAML answer came for no waiting login");
        const page = new URL(webReturnTo("", baseUrl));
        page.searchParams.set("error", "No login is waiting for this answer");
        res.redirect(303, page.toString());
        return;
      }
      const next = new URL(`${baseUrl}${CALLBACK_PATH}`);
      next.searchParams.set("state", String(relayState));
      next.searchParams.set("saml", token);
      res.redirect(303, next.toString());
    } catch (error) {
      logAndFail(ctx, res, "Failed to take the SAML answer", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/saml/metadata:
   *   get:
   *     summary: SAML service provider metadata
   *     description: Public. The metadata XML of one SAML provider, to give to the identity provider.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: query
   *         name: provider
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Metadata XML.
   *       404:
   *         description: No enabled SAML provider with that id.
   */
  router.get("/saml/metadata", async (req: Request, res: Response) => {
    try {
      const id = Number.parseInt(String(req.query.provider ?? ""), 10);
      const provider = Number.isInteger(id) ? await store.resolve(id) : null;
      if (!provider || provider.type !== "saml") {
        res.status(404).json({ error: "SAML provider not found" });
        return;
      }
      const xml = await samlMetadata(
        ctx,
        provider.config,
        getRequestBaseUrlWithForceHTTPS(req),
      );
      res.type("application/samlmetadata+xml").send(xml);
    } catch (error) {
      logAndFail(ctx, res, "Failed to build SAML metadata", error);
    }
  });

  async function selfLinkAllowed(): Promise<boolean> {
    return (await ctx.settings.get("allowSelfLink")) !== false;
  }

  /**
   * @openapi
   * /plugin-api/sso/links:
   *   get:
   *     summary: The current user's SSO links
   *     description: Each enabled provider and whether the signed in user is linked to it.
   *     tags:
   *       - SSO
   *     responses:
   *       200:
   *         description: "{ allowed, providers, result } where each provider has id, label and linked, and result is the outcome of the last link, given once."
   */
  router.get("/links", async (_req: Request, res: Response) => {
    try {
      const userId = ctx.currentActor();
      if (!userId) return res.status(401).json({ error: "Not signed in" });
      const linked = new Set(
        (await ctx.auth.identities.list(userId)).map(
          (identity) => identity.provider,
        ),
      );
      // The result of a link finished in another tab, shown once.
      const resultKey = `${LINK_RESULT_PREFIX}${userId}`;
      const result = await ctx.kv.get(resultKey);
      if (result) await ctx.kv.delete(resultKey);
      res.json({
        allowed: await selfLinkAllowed(),
        ...(typeof result === "string" ? { result } : {}),
        providers: (await store.listInstances()).map((instance) => ({
          id: instance.id,
          label: instance.label,
          linked: linked.has(login.providerKeyOf(instance.id)),
        })),
      });
    } catch (error) {
      logAndFail(ctx, res, "Failed to load SSO links", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/links/start:
   *   post:
   *     summary: Start linking an SSO provider
   *     description: Gives a one time address for the signed in user to open in a browser tab. It goes on to the provider, and when the provider sends them back its identity is tied to their account. GET /plugin-api/sso/links then reports the result once.
   *     tags:
   *       - SSO
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               provider:
   *                 type: string
   *     responses:
   *       200:
   *         description: "{ redirectUrl }"
   *       403:
   *         description: An admin turned linking off.
   *       404:
   *         description: No such provider.
   */
  router.post("/links/start", async (req: Request, res: Response) => {
    try {
      const userId = ctx.currentActor();
      if (!userId) return res.status(401).json({ error: "Not signed in" });
      if (!(await selfLinkAllowed())) {
        return res.status(403).json({ error: "Linking is turned off" });
      }
      const provider =
        typeof req.body?.provider === "string" ? req.body.provider : null;
      if (!provider) {
        return res.status(400).json({ error: "Provider is required" });
      }
      const token = crypto.randomBytes(24).toString("base64url");
      await linkStarts.add(token, {
        userId,
        provider,
        createdAt: Date.now(),
      });
      const base = getRequestBaseUrlWithForceHTTPS(req).replace(
        /(?<!\/)\/+$/,
        "",
      );
      res.json({ redirectUrl: `${base}/plugin-api/sso/links/go/${token}` });
    } catch (error) {
      if (error instanceof LoginMethodError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      logAndFail(ctx, res, "Failed to start SSO link", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/links/go/{token}:
   *   get:
   *     summary: Open the provider to link an account
   *     description: The address /links/start gave, opened in a browser tab. Only the person who asked can use it, once, within two minutes. Sends the browser on to the provider.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       302:
   *         description: On to the provider.
   *       401:
   *         description: Not signed in.
   *       404:
   *         description: Unknown, used, expired or someone else's link.
   */
  router.get("/links/go/:token", async (req: Request, res: Response) => {
    try {
      const userId = ctx.currentActor();
      if (!userId) return res.status(401).json({ error: "Not signed in" });
      const key = `${LINK_GO_PREFIX}${String(req.params.token)}`;
      const entry = (await ctx.kv.get(key)) as {
        userId?: unknown;
        provider?: unknown;
        createdAt?: unknown;
      } | null;
      if (entry) await ctx.kv.delete(key);
      if (
        !entry ||
        entry.userId !== userId ||
        typeof entry.provider !== "string" ||
        typeof entry.createdAt !== "number" ||
        Date.now() - entry.createdAt > LINK_GO_TTL_MS
      ) {
        return res.status(404).json({ error: "This link expired" });
      }
      if (!(await selfLinkAllowed())) {
        return res.status(403).json({ error: "Linking is turned off" });
      }
      const base = getRequestBaseUrlWithForceHTTPS(req).replace(
        /(?<!\/)\/+$/,
        "",
      );
      const { redirectUrl } = await login.start(req as never, entry.provider, {
        linkUserId: userId,
        returnTo: `${base}/`,
      });
      res.redirect(302, redirectUrl);
    } catch (error) {
      if (error instanceof LoginMethodError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      logAndFail(ctx, res, "Failed to start SSO link", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/links/{provider}:
   *   delete:
   *     summary: Unlink an SSO provider
   *     description: Removes the provider from the signed in user's account.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: path
   *         name: provider
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Unlinked.
   *       409:
   *         description: It is the user's only way to sign in.
   */
  router.delete("/links/:provider", async (req: Request, res: Response) => {
    try {
      const userId = ctx.currentActor();
      if (!userId) return res.status(401).json({ error: "Not signed in" });
      await ctx.auth.identities.unlink(
        userId,
        login.providerKeyOf(String(req.params.provider)),
      );
      res.json({ success: true });
    } catch (error) {
      const refused = error as { status?: number; code?: string };
      if (refused.code === "last_login") {
        res.status(refused.status ?? 409).json({
          error: "Set a password before unlinking your only sign in",
          code: refused.code,
        });
        return;
      }
      logAndFail(ctx, res, "Failed to unlink SSO", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/backchannel-logout:
   *   post:
   *     summary: OIDC back-channel logout
   *     description: Public. Where an identity provider sends a signed logout token. Ends the Termix sessions that came from the matching provider login.
   *     tags:
   *       - SSO
   *     requestBody:
   *       required: true
   *       content:
   *         application/x-www-form-urlencoded:
   *           schema:
   *             type: object
   *             properties:
   *               logout_token:
   *                 type: string
   *     responses:
   *       200:
   *         description: Logout processed.
   *       400:
   *         description: Missing, invalid or unknown logout token.
   */
  router.post("/backchannel-logout", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const logoutToken = (req.body as Record<string, unknown> | undefined)
      ?.logout_token;
    if (typeof logoutToken !== "string" || !logoutToken) {
      res.status(400).json({ error: "missing logout_token" });
      return;
    }

    let issuer: string | null = null;
    let clientIds: string[] = [];
    try {
      const parts = logoutToken.split(".");
      if (parts.length === 3) {
        const claims = JSON.parse(Buffer.from(parts[1], "base64").toString());
        issuer = typeof claims.iss === "string" ? claims.iss : null;
        clientIds = [claims.aud].flat();
      }
    } catch {
      issuer = null;
    }
    if (!issuer) {
      res.status(400).json({ error: "invalid logout_token" });
      return;
    }

    try {
      const provider = await store.resolveByIssuer(issuer, clientIds);
      if (!provider) {
        ctx.log.warn(`Back-channel logout for unknown issuer ${issuer}`);
        res.status(400).json({ error: "unknown issuer" });
        return;
      }
      const claims = await validateLogoutToken(logoutToken, provider.config);

      if (seenLogoutJti.get(claims.jti)) {
        res.status(200).json({ ok: true });
        return;
      }

      try {
        await ctx.auth.revokeSessions({
          providerId: provider.rowId,
          sub: claims.sub,
          sid: claims.sid,
        });
      } catch (error) {
        logAndFail(ctx, res, "logout processing failed", error);
        return;
      }
      seenLogoutJti.set(claims.jti, true);
      res.status(200).json({ ok: true });
    } catch (error) {
      ctx.log.warn(`Back-channel logout failed: ${String(error)}`);
      res.status(400).json({ error: "invalid logout_token" });
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/config:
   *   get:
   *     summary: Default provider's public configuration
   *     description: Public, for the phone apps. The client id, issuer, authorization URL and scopes of the default provider, or null.
   *     tags:
   *       - SSO
   *     responses:
   *       200:
   *         description: Public configuration, or null.
   */
  router.get("/config", async (_req: Request, res: Response) => {
    try {
      const provider = await store.resolve(null);
      if (!provider) {
        res.json(null);
        return;
      }
      const { config } = provider;
      res.json({
        client_id: config.client_id,
        issuer_url: config.issuer_url,
        authorization_url: config.authorization_url,
        scopes: config.scopes,
      });
    } catch (error) {
      logAndFail(ctx, res, "Failed to get OIDC config", error);
    }
  });

  registerProviderRoutes(router, ctx, store);
}
