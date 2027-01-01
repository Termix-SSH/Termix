import type { Request, Response, Router } from "express";
import { getRequestBaseUrlWithForceHTTPS } from "../../http/request-origin.js";
import type { FeatureContext } from "../types.js";
import {
  applyProviderDefaults,
  fetchWithOptions,
  buildFetchOptions,
  isValidOidcIssuer,
  normalizeIssuer,
} from "./oidc-protocol.js";
import { isSsoType, type ProviderStore } from "./providers.js";
import { redirectUriFor } from "./login.js";
import type { OidcConfig, ProviderRow, SsoProviderType } from "./types.js";
import {
  SAML_METADATA_PATH,
  parseIdpMetadata,
  samlEntityId,
  samlMetadata,
  splitCerts,
} from "./saml.js";
import { readRoleMap } from "../../../types/role-map.js";
import { asString, isHttpUrl } from "../../utils/values.js";
import { logAndFail } from "../shared/responses.js";
import { getErrorMessage } from "../../utils/error-message.js";

const REQUIRED_OIDC_FIELDS = [
  "client_id",
  "client_secret",
  "issuer_url",
  "authorization_url",
  "token_url",
] as const;

const URL_FIELDS = [
  "authorization_url",
  "token_url",
  "userinfo_url",
  "end_session_url",
] as const;

/** Whether a kept client secret would go to another server than before. */
function movesSecret(
  type: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean {
  if (!before.client_secret) return false;
  const origin = (config: Record<string, unknown>) => {
    const { token_url } = applyProviderDefaults(
      config as unknown as OidcConfig,
      type,
    );
    return isHttpUrl(token_url) ? new URL(token_url).origin : "";
  };
  return origin(before) !== origin(after);
}

/** Adding and changing providers, for people with sso.manage. */
export function registerProviderRoutes(
  router: Router,
  ctx: FeatureContext,
  store: ProviderStore,
): void {
  async function present(req: Request, row: ProviderRow) {
    const config = await store.parseConfig(row.config);
    const {
      client_secret: secret,
      saml_sp_private_key: spKey,
      ...rest
    } = config;
    const baseUrl = getRequestBaseUrlWithForceHTTPS(req);
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      enabled: !!row.enabled,
      displayOrder: row.displayOrder,
      legacyCallback: !!row.legacyCallback,
      config: rest,
      hasClientSecret: typeof secret === "string" && secret.length > 0,
      hasSpPrivateKey: typeof spKey === "string" && spKey.length > 0,
      redirectUri: redirectUriFor(baseUrl, {
        legacyCallback: !!row.legacyCallback,
        type: row.type as SsoProviderType,
      }),
      ...(row.type === "saml"
        ? {
            samlEntityId: samlEntityId(
              baseUrl,
              config as unknown as OidcConfig,
            ),
            samlMetadataUrl: `${baseUrl}${SAML_METADATA_PATH}?provider=${row.id}`,
          }
        : {}),
    };
  }

  /** Checks a full provider config; returns the error to show, if any. */
  function validate(type: SsoProviderType, config: Partial<OidcConfig>) {
    const badLine = readRoleMap(config.role_map).bad[0];
    if (badLine) {
      return `Group roles need one group:role per line: ${badLine.slice(0, 80)}`;
    }
    if (type === "saml") {
      if (!isHttpUrl(config.saml_entry_point)) {
        return "The IdP sign in URL must be an HTTP(S) URL";
      }
      if (splitCerts(config.saml_idp_cert).length === 0) {
        return "The IdP signing certificate is required";
      }
      const key = config.saml_sp_private_key?.trim();
      if (key && !/-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(key)) {
        return "The signing key must be a PEM private key";
      }
      return null;
    }
    if (type === "oidc") {
      const missing = REQUIRED_OIDC_FIELDS.filter((field) => !config[field]);
      if (missing.length > 0) {
        return `Missing required OIDC fields: ${missing.join(", ")}`;
      }
    } else if (!config.client_id || !config.client_secret) {
      return "Client ID and Client Secret are required";
    }
    if (config.issuer_url && !isValidOidcIssuer(config.issuer_url)) {
      return "Issuer URL must be an HTTP(S) issuer and not a userinfo endpoint";
    }
    for (const field of URL_FIELDS) {
      const value = config[field];
      if (value && !isHttpUrl(value)) {
        return `${field} must be an HTTP(S) URL`;
      }
    }
    return null;
  }

  // Everything below manages providers.
  const manage = ctx.rbac.require("manage") as never;

  /**
   * @openapi
   * /plugin-api/sso/providers/{id}/test:
   *   post:
   *     summary: Check a saved provider configuration
   *     description: Checks the stored settings without starting a login. Needs sso.manage.
   *     tags: [SSO]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: integer }
   *     responses:
   *       200: { description: Configuration checked. }
   *       400: { description: Invalid provider configuration. }
   *       403: { description: Missing permission. }
   *       404: { description: Unknown provider. }
   */
  router.post("/providers/:id/test", manage, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const row = Number.isSafeInteger(id) ? await store.findRow(id) : null;
      if (!row) return void res.sendStatus(404);
      const config = applyProviderDefaults(
        (await store.parseConfig(row.config)) as unknown as OidcConfig,
        row.type,
      );
      if (!isSsoType(row.type) || validate(row.type, config)) {
        return void res.status(400).json({ ok: false });
      }
      if (row.type === "saml")
        await samlMetadata(ctx, config, getRequestBaseUrlWithForceHTTPS(req));
      res.json({ ok: true });
    } catch {
      res.status(400).json({ ok: false });
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/providers:
   *   get:
   *     summary: List SSO providers
   *     description: Every OIDC, GitHub, Google and SAML provider with its redirect URI or ACS URL. Secrets are never sent, only whether one is set. envRoleMap is OIDC_ROLE_MAP, which wins over the role map of every provider. Needs sso.manage.
   *     tags:
   *       - SSO
   *     responses:
   *       200:
   *         description: Providers.
   *       403:
   *         description: Missing permission.
   */
  router.get("/providers", manage, async (req: Request, res: Response) => {
    try {
      const rows = await store.listRows();
      res.json({
        providers: await Promise.all(rows.map((row) => present(req, row))),
        newRedirectUri: redirectUriFor(getRequestBaseUrlWithForceHTTPS(req), {
          legacyCallback: false,
        }),
        // Set on the server, so the forms can show it as locked.
        envRoleMap: process.env.OIDC_ROLE_MAP?.trim() || null,
      });
    } catch (error) {
      logAndFail(ctx, res, "Failed to list SSO providers", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/providers:
   *   post:
   *     summary: Add an SSO provider
   *     description: Adds an OIDC, GitHub, Google or SAML provider. GitHub and Google fill in their own endpoints. Needs sso.manage.
   *     tags:
   *       - SSO
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               type:
   *                 type: string
   *                 enum: [oidc, github, google, saml]
   *               enabled:
   *                 type: boolean
   *               config:
   *                 type: object
   *     responses:
   *       201:
   *         description: Provider added.
   *       400:
   *         description: Missing or invalid fields.
   *       403:
   *         description: Missing permission.
   */
  /**
   * @openapi
   * /plugin-api/sso/providers/saml-metadata:
   *   post:
   *     summary: Read a SAML identity provider's metadata
   *     description: Fetches the metadata from a URL, or reads pasted XML, and returns the sign in URL, entity id and signing certificates for the provider form. Saves nothing. Needs sso.manage.
   *     tags:
   *       - SSO
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               url:
   *                 type: string
   *               xml:
   *                 type: string
   *     responses:
   *       200:
   *         description: The fields read from the metadata.
   *       400:
   *         description: The metadata could not be read.
   *       403:
   *         description: Missing permission.
   */
  router.post(
    "/providers/saml-metadata",
    manage,
    async (req: Request, res: Response) => {
      const { url, xml } = req.body ?? {};
      let text = typeof xml === "string" ? xml : "";
      try {
        if (!text) {
          if (!isHttpUrl(url)) {
            res
              .status(400)
              .json({ error: "A metadata URL or XML is required" });
            return;
          }
          // An admin typed this address, so a private host is fine.
          const response = await fetchWithOptions(String(url), {
            allowHosts: [new URL(String(url)).hostname],
          });
          if (!response.ok) {
            res
              .status(400)
              .json({ error: `The metadata URL answered ${response.status}` });
            return;
          }
          text = await response.text();
        }
        if (text.length > 2 * 1024 * 1024) {
          res.status(400).json({ error: "The metadata is too large" });
          return;
        }
        res.json(parseIdpMetadata(text));
      } catch (error) {
        res.status(400).json({
          error: getErrorMessage(error),
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/sso/providers/oidc-discovery:
   *   post:
   *     summary: Read an OpenID Connect provider's own settings
   *     description: Fetches the discovery document of an issuer and returns the issuer, authorization and token URL for the provider form. Saves nothing. Needs sso.manage.
   *     tags:
   *       - SSO
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [issuer_url]
   *             properties:
   *               issuer_url:
   *                 type: string
   *               ca_cert:
   *                 type: string
   *                 description: A private CA the provider's certificate chains to.
   *     responses:
   *       200:
   *         description: The fields read from the provider.
   *       400:
   *         description: The settings could not be read.
   *       403:
   *         description: Missing permission.
   */
  router.post(
    "/providers/oidc-discovery",
    manage,
    async (req: Request, res: Response) => {
      const issuer = normalizeIssuer(asString(req.body?.issuer_url));
      if (!isHttpUrl(issuer) || !isValidOidcIssuer(issuer))
        return res.status(400).json({ error: "Enter the issuer URL first" });
      try {
        // An admin typed this address, so a private host is fine.
        const response = await fetchWithOptions(
          `${issuer}/.well-known/openid-configuration`,
          buildFetchOptions(asString(req.body?.ca_cert), [issuer]),
        );
        if (!response.ok)
          return res
            .status(400)
            .json({ error: `The issuer answered ${response.status}` });
        const document = (await response.json()) as Record<string, unknown>;
        const authorization = document?.authorization_endpoint;
        const token = document?.token_endpoint;
        if (!isHttpUrl(authorization) || !isHttpUrl(token))
          return res
            .status(400)
            .json({ error: "The issuer does not list its addresses" });
        res.json({
          issuer_url: issuer,
          authorization_url: authorization,
          token_url: token,
        });
      } catch (error) {
        res.status(400).json({ error: getErrorMessage(error) });
      }
    },
  );

  router.post("/providers", manage, async (req: Request, res: Response) => {
    try {
      const {
        name,
        type,
        enabled = true,
        displayOrder = 0,
        config = {},
      } = req.body ?? {};
      if (typeof name !== "string" || !name.trim()) {
        res.status(400).json({ error: "Provider name is required" });
        return;
      }
      if (!isSsoType(type)) {
        res.status(400).json({ error: "Invalid provider type" });
        return;
      }
      const full = applyProviderDefaults(config as OidcConfig, type);
      const invalid = validate(type, full);
      if (invalid) {
        res.status(400).json({ error: invalid });
        return;
      }
      const row = await store.create({
        name: name.trim(),
        type,
        enabled: !!enabled,
        displayOrder: Number(displayOrder) || 0,
        config: { ...(config as Record<string, unknown>) },
      });
      await ctx.audit.record({
        action: "sso_provider_create",
        resourceType: "sso_provider",
        resourceId: String(row.id),
        resourceName: row.name,
        success: true,
      });
      res.status(201).json(await present(req, row));
    } catch (error) {
      logAndFail(ctx, res, "Failed to create SSO provider", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/providers/{id}:
   *   put:
   *     summary: Update an SSO provider
   *     description: Changes a provider. Config fields are merged over the stored ones; an empty client secret keeps the stored secret, unless the token URL moves to another server. legacyCallback false moves it to the new redirect URI. Needs sso.manage.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               enabled:
   *                 type: boolean
   *               displayOrder:
   *                 type: integer
   *               config:
   *                 type: object
   *                 description: The same fields as when creating one
   *     responses:
   *       200:
   *         description: Provider updated.
   *       400:
   *         description: Invalid fields.
   *       403:
   *         description: Missing permission.
   *       404:
   *         description: Provider not found.
   */
  router.put("/providers/:id", manage, async (req: Request, res: Response) => {
    try {
      const id = Number.parseInt(String(req.params.id), 10);
      const row = Number.isInteger(id) ? await store.findRow(id) : null;
      if (!row) {
        res.status(404).json({ error: "Provider not found" });
        return;
      }
      const { name, enabled, displayOrder, config, legacyCallback } =
        req.body ?? {};
      const values: Parameters<ProviderStore["update"]>[1] = {};
      if (name !== undefined) {
        if (typeof name !== "string" || !name.trim()) {
          res.status(400).json({ error: "Provider name is required" });
          return;
        }
        values.name = name.trim();
      }
      if (enabled !== undefined) values.enabled = !!enabled;
      if (displayOrder !== undefined) {
        values.displayOrder = Number(displayOrder) || 0;
      }
      if (legacyCallback !== undefined) {
        values.legacyCallback = !!legacyCallback;
      }
      if (config && typeof config === "object") {
        const incoming = { ...(config as Record<string, unknown>) };
        if (!incoming.client_secret) delete incoming.client_secret;
        if (!incoming.saml_sp_private_key) delete incoming.saml_sp_private_key;
        const stored = await store.parseConfig(row.config);
        const merged = { ...stored, ...incoming };
        if (!incoming.client_secret && movesSecret(row.type, stored, merged)) {
          res.status(400).json({
            error:
              "Type the client secret again to use it with another token address",
          });
          return;
        }
        const invalid = validate(
          row.type as SsoProviderType,
          applyProviderDefaults(merged as unknown as OidcConfig, row.type),
        );
        if (invalid) {
          res.status(400).json({ error: invalid });
          return;
        }
        values.config = merged;
      }
      const updated = await store.update(id, values);
      await ctx.audit.record({
        action: "sso_provider_update",
        resourceType: "sso_provider",
        resourceId: String(id),
        resourceName: updated?.name ?? row.name,
        success: true,
      });
      res.json(await present(req, updated ?? row));
    } catch (error) {
      logAndFail(ctx, res, "Failed to update SSO provider", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/sso/providers/{id}:
   *   delete:
   *     summary: Delete an SSO provider
   *     description: Refused while users still sign in with it. Needs sso.manage.
   *     tags:
   *       - SSO
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Provider deleted.
   *       403:
   *         description: Missing permission.
   *       404:
   *         description: Provider not found.
   *       409:
   *         description: Users are still linked to it.
   */
  router.delete(
    "/providers/:id",
    manage,
    async (req: Request, res: Response) => {
      try {
        const id = Number.parseInt(String(req.params.id), 10);
        const row = Number.isInteger(id) ? await store.findRow(id) : null;
        if (!row) {
          res.status(404).json({ error: "Provider not found" });
          return;
        }
        if ((await ctx.auth.countLinkedUsers(String(id))) > 0) {
          res.status(409).json({
            error:
              "Users still sign in with this provider. Disable it instead, or remove those users first.",
          });
          return;
        }
        await store.remove(id);
        await ctx.audit.record({
          action: "sso_provider_delete",
          resourceType: "sso_provider",
          resourceId: String(id),
          resourceName: row.name,
          success: true,
        });
        res.json({ message: "SSO provider deleted" });
      } catch (error) {
        logAndFail(ctx, res, "Failed to delete SSO provider", error);
      }
    },
  );
}
