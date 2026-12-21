// Routes guests, frames and sign-in pages reach.

import type { AuthenticatedRequest } from "../../../../types/index.js";
import { type Request, type Response, type Router } from "express";
import { databaseLogger } from "../../../utils/logger.js";
import { getPluginRuntime } from "../../../plugins/index.js";
import { describePluginFrontend } from "../../../plugins/assets.js";
import { readViewGrant } from "../../../plugins/web-view-grants.js";
import {
  CeremonyError,
  finishCeremony,
  startCeremony,
} from "../../../auth/webauthn-ceremonies.js";
import {
  listGuestPlugins,
  listPreLoginPlugins,
} from "../../../plugins/public-list.js";
import { getAuditUsername, logAudit } from "../../../utils/audit-logger.js";
import { authManager, authenticateJWT } from "./shared.js";

const MAX_FRAME_TOKEN_IDS = 200;
/** A ceremony call from the shell for one of a plugin's frames. */
async function runCeremonyStep(
  req: Request,
  res: Response,
  step: "options" | "finish",
): Promise<void> {
  const authReq = req as AuthenticatedRequest & { apiKeyId?: string };
  // The shell asks for a signed-in page, never a frame token or an API key.
  if (!authReq.sessionId || authReq.apiKeyId) {
    res.status(401).json({ error: "A login session is required" });
    return;
  }
  const pluginId = String(req.params.id);
  const ceremonyId = String(req.params.ceremonyId);
  const userId = authReq.userId as string;
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !/^[a-z][a-z0-9+.-]*:\/\//i.test(origin)) {
    res.status(400).json({ error: "An origin is required" });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  try {
    const result =
      step === "options"
        ? await startCeremony({
            pluginId,
            ceremonyId,
            userId,
            sessionId: authReq.sessionId,
            origin,
            extra: body.extra,
          })
        : await finishCeremony({
            pluginId,
            ceremonyId,
            ticket: body.ticket,
            userId,
            sessionId: authReq.sessionId,
            response: body.response,
          });
    if (step === "finish") {
      await logAudit({
        userId,
        username: await getAuditUsername(userId),
        action: "plugin_webauthn_ceremony",
        resourceType: "plugin",
        resourceId: pluginId,
        resourceName: pluginId,
        details: JSON.stringify({ ceremonyId }),
        success: true,
      }).catch(() => undefined);
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  } catch (error) {
    if (error instanceof CeremonyError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const status = (error as { status?: unknown })?.status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      res.status(status).json({
        error: error instanceof Error ? error.message.slice(0, 300) : "Refused",
      });
      return;
    }
    databaseLogger.error("A plugin WebAuthn step failed", error, {
      operation: "plugin_webauthn_ceremony",
      pluginId,
    });
    res.status(500).json({ error: "The step failed" });
  }
}

export function registerPublicRoutes(router: Router): void {
  /**
   * @openapi
   * /plugins/public:
   *   get:
   *     summary: List the plugin frontends anonymous guest pages need
   *     description: >
   *       No auth. A shared-session or collab guest link has no session, yet its
   *       page still draws surfaces a plugin provides (a remote desktop stream).
   *       Returns only enabled plugins whose manifest sets contributes.guest,
   *       with the fields the browser loader needs and nothing operational,
   *       plus the ?view= names each serves to guests (contributes.guestViews).
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: Guest-capable plugins.
   */
  router.get("/public", async (_req: Request, res: Response) => {
    try {
      res.json(await listGuestPlugins());
    } catch (error) {
      databaseLogger.error(
        "Failed to list guest plugins",
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_list_public" },
      );
      res.status(500).json({ error: "Failed to list plugins" });
    }
  });

  /**
   * @openapi
   * /plugins/public-manifest:
   *   get:
   *     summary: List the plugin frontends the login screen needs
   *     description: >
   *       No auth. The login screen draws login methods and second-factor steps
   *       that plugins provide, before anyone has signed in. Returns only
   *       enabled plugins that contribute login methods or second factors, with
   *       the fields the browser loader needs and the ids they contribute.
   *       Nothing operational: no versions, capabilities, grants, settings or
   *       errors.
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: Login-capable plugins.
   */
  router.get("/public-manifest", async (_req: Request, res: Response) => {
    try {
      res.json(await listPreLoginPlugins());
    } catch (error) {
      databaseLogger.error(
        "Failed to list login plugins",
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_list_public_manifest" },
      );
      res.status(500).json({ error: "Failed to list plugins" });
    }
  });

  /**
   * @openapi
   * /plugins:
   *   get:
   *     summary: List installed plugins and their runtime state
   *     description: >
   *       Returns every plugin known to the database, merged with the loader's
   *       live state so the UI can tell "enabled but failed" from "disabled".
   *       Open to any authenticated user, not just admins: the app shell calls
   *       this on every session to decide which plugin-contributed tabs and
   *       rail items to register, so gating it behind admin.plugins.manage
   *       would break the shell for non-admin users.
   *
   *       Non-admins get only what the shell needs. What a plugin is allowed to
   *       do, what has been granted to it and why it failed are operational
   *       details, so capabilities, grants, lastError and publicRoutes are
   *       included only for holders of admin.plugins.manage. publicRoutes lists
   *       the HTTP paths and socket paths a running plugin serves without
   *       core's login check.
   *
   *       The frontend fields drive the browser's plugin loader: `frontend`
   *       says there is a bundle at /plugin-assets/<id>/frontend.js,
   *       `assetVersion` is its cache key, `css` says a stylesheet sits beside
   *       it, and `locales` lists the languages it ships ("en" and xx_YY).
   *       `dependencies` and `optionalDependencies` let the loader activate
   *       frontends in the same order the server does. `engine` holds the
   *       manifest's `api` and `termix` ranges, so other clients (the mobile
   *       app) can tell whether they understand the plugin.
   *
   *       On a desktop linked to a server, `runsOnServer` marks plugins that
   *       only run on that server and stay off here on purpose, and, for
   *       admins, `managedByServer` marks plugins whose on/off state the server
   *       decides.
   *
   *       While TERMIX_SAFE_MODE is on, an enabled plugin that safe mode keeps
   *       off reports `state: "safe-mode"`. A layout or theme plugin never
   *       loads, so it reports `state: "retired"` and `enabled: false`.
   *       `needsUpdate: true` marks a plugin that can't run here until it gets
   *       a new release (made for plugin API 1, another Termix, or a layout).
   *     tags:
   *       - Plugins
   *     responses:
   *       200:
   *         description: List of plugins.
   */
  /**
   * @openapi
   * /plugins/{id}/frame-token:
   *   post:
   *     summary: Get a short token for a plugin's sandboxed frames
   *     description: >
   *       The shell asks for one on behalf of a plugin whose UI runs in sandboxed
   *       frames. The token opens only that plugin's own /plugin-api and
   *       /plugin-ws routes, ends with the session and lasts a few minutes.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The token and how many seconds it lasts.
   *       401:
   *         description: Not signed in with a session.
   *       404:
   *         description: No such running plugin with framed views.
   */
  router.post(
    "/:id/frame-token",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest & { apiKeyId?: string };
      const pluginId = String(req.params.id);
      // Frames belong to a signed-in page, never to an API key.
      if (!authReq.sessionId || authReq.apiKeyId) {
        res.status(401).json({ error: "A login session is required" });
        return;
      }
      const plugin = getPluginRuntime().loader.get(pluginId);
      if (
        !plugin ||
        plugin.state !== "active" ||
        describePluginFrontend(plugin).frontendIsolation !== "frame"
      ) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      try {
        const { token, expiresIn } = await authManager.issuePluginFrameToken(
          authReq.userId as string,
          authReq.sessionId,
          pluginId,
        );
        res.setHeader("Cache-Control", "no-store");
        res.json({ token, expiresIn });
      } catch (error) {
        databaseLogger.error("Failed to issue a plugin frame token", error, {
          operation: "plugin_frame_token",
          pluginId,
        });
        res.status(500).json({ error: "Could not issue a token" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/download-tickets:
   *   post:
   *     summary: Get a one use link for a big download from a plugin's frame
   *     description: >
   *       The shell asks for one when a plugin frame wants to save a file from
   *       one of the plugin's own GET routes. The answer is a ticket for that
   *       exact path and query. Adding it as the _download query parameter to
   *       /plugin-api/{id}{path} lets the browser download the file directly,
   *       once, within a minute. Login sessions only.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [path]
   *             properties:
   *               path:
   *                 type: string
   *                 description: Path under the plugin's routes, with its query.
   *     responses:
   *       200:
   *         description: The ticket and the path it is for.
   *       400:
   *         description: Not a plain path under the plugin's routes.
   *       401:
   *         description: Not signed in with a session.
   *       404:
   *         description: No such running plugin.
   *       429:
   *         description: Too many open tickets for this session.
   */
  router.post(
    "/:id/download-tickets",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest & { apiKeyId?: string };
      const pluginId = String(req.params.id);
      if (!authReq.sessionId || authReq.apiKeyId) {
        res.status(401).json({ error: "A login session is required" });
        return;
      }
      const plugin = getPluginRuntime().loader.get(pluginId);
      if (!plugin || plugin.state !== "active") {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const { downloadTarget, issueDownloadTicket } =
        await import("../../../plugins/download-tickets.js");
      const target = downloadTarget((req.body as { path?: unknown })?.path);
      if (!target) {
        res.status(400).json({ error: "Invalid path" });
        return;
      }
      try {
        const { token } = await authManager.issuePluginFrameToken(
          authReq.userId as string,
          authReq.sessionId,
          pluginId,
        );
        const ticket = issueDownloadTicket({
          pluginId,
          sessionId: authReq.sessionId,
          target,
          token,
        });
        if (!ticket) {
          res.status(429).json({ error: "Too many downloads at once" });
          return;
        }
        res.setHeader("Cache-Control", "no-store");
        res.json({ ticket, path: target });
      } catch (error) {
        databaseLogger.error("Failed to issue a download ticket", error, {
          operation: "plugin_download_ticket",
          pluginId,
        });
        res.status(500).json({ error: "Could not issue a ticket" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/image:
   *   get:
   *     summary: Load a picture from another site for a plugin view
   *     description: >
   *       Plugin views may only show pictures from the plugin's own assets, so
   *       a picture from elsewhere comes through here. Only for a running
   *       plugin with network:outbound or network:sockets granted. The answer is the picture
   *       itself; anything that is not an image, over 5 MB, on this machine or
   *       at a cloud metadata address is refused.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: url
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The picture.
   *       400:
   *         description: Not an http or https address.
   *       403:
   *         description: The plugin may not load pictures, or the address is not allowed.
   *       404:
   *         description: No such running plugin.
   *       413:
   *         description: The picture is over 5 MB.
   *       415:
   *         description: The address is not a picture.
   *       502:
   *         description: The picture could not be loaded.
   */
  router.get(
    "/:id/image",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const pluginId = String(req.params.id);
      const plugin = getPluginRuntime().loader.get(pluginId);
      if (!plugin || plugin.state !== "active") {
        res.status(404).json({ error: "Not found" });
        return;
      }
      const { hasCapability } = await import("../../../plugins/permissions.js");
      const declared = plugin.manifest.capabilities;
      // Either one already lets the plugin reach other sites.
      if (
        !(await hasCapability(pluginId, "network:outbound", declared)) &&
        !(await hasCapability(pluginId, "network:sockets", declared))
      ) {
        res.status(403).json({ error: "This plugin may not load pictures" });
        return;
      }
      const { fetchImage, ImageProxyError } =
        await import("../../../plugins/image-proxy.js");
      try {
        const { type, body } = await fetchImage(req.query.url);
        res.setHeader("Content-Type", type);
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
        res.send(body);
      } catch (error) {
        const status = error instanceof ImageProxyError ? error.status : 502;
        res.status(status).json({
          error:
            error instanceof ImageProxyError
              ? error.message
              : "The picture could not be loaded",
        });
      }
    },
  );

  /**
   * @openapi
   * /plugins/frame-tokens:
   *   post:
   *     summary: Get short tokens for several plugins' sandboxed frames at once
   *     description: >
   *       The same as /plugins/{id}/frame-token for a list of plugins, so a page
   *       load asks once instead of once per plugin. Plugins that are not running
   *       with framed views are left out of the answer.
   *     tags:
   *       - Plugins
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [ids]
   *             properties:
   *               ids:
   *                 type: array
   *                 items:
   *                   type: string
   *     responses:
   *       200:
   *         description: A token and how many seconds it lasts, per plugin id.
   *       400:
   *         description: ids is not a list of plugin ids.
   *       401:
   *         description: Not signed in with a session.
   */
  router.post(
    "/frame-tokens",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest & { apiKeyId?: string };
      // Frames belong to a signed-in page, never to an API key.
      if (!authReq.sessionId || authReq.apiKeyId) {
        res.status(401).json({ error: "A login session is required" });
        return;
      }
      const ids = (req.body as { ids?: unknown } | undefined)?.ids;
      if (
        !Array.isArray(ids) ||
        ids.length > MAX_FRAME_TOKEN_IDS ||
        !ids.every(
          (id) => typeof id === "string" && /^[a-z][a-z0-9-]*$/.test(id),
        )
      ) {
        res.status(400).json({ error: "ids must be a list of plugin ids" });
        return;
      }
      const { loader } = getPluginRuntime();
      const tokens: Record<string, { token: string; expiresIn: number }> = {};
      try {
        for (const pluginId of new Set(ids as string[])) {
          const plugin = loader.get(pluginId);
          if (
            !plugin ||
            plugin.state !== "active" ||
            describePluginFrontend(plugin).frontendIsolation !== "frame"
          ) {
            continue;
          }
          tokens[pluginId] = await authManager.issuePluginFrameToken(
            authReq.userId as string,
            authReq.sessionId,
            pluginId,
          );
        }
        res.setHeader("Cache-Control", "no-store");
        res.json({ tokens });
      } catch (error) {
        databaseLogger.error("Failed to issue plugin frame tokens", error, {
          operation: "plugin_frame_tokens",
        });
        res.status(500).json({ error: "Could not issue a token" });
      }
    },
  );

  /**
   * @openapi
   * /plugins/{id}/web-views/{grant}:
   *   get:
   *     summary: Read a page a plugin let its frames show
   *     description: >
   *       The shell reads the address behind a grant the plugin's backend made
   *       with ctx.desktop.grantView, to draw that page for one of the plugin's
   *       frames. Only the person (and session) the grant was made for gets it,
   *       never a frame token or an API key.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: grant
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The page address.
   *       401:
   *         description: Not signed in with a session.
   *       404:
   *         description: No such grant for this plugin and person.
   */
  router.get(
    "/:id/web-views/:grant",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const authReq = req as AuthenticatedRequest & { apiKeyId?: string };
      if (!authReq.sessionId || authReq.apiKeyId) {
        res.status(401).json({ error: "A login session is required" });
        return;
      }
      const entry = readViewGrant(
        String(req.params.id),
        req.params.grant,
        authReq.userId as string,
        authReq.sessionId,
      );
      if (!entry) {
        res.status(404).json({ error: "Not found" });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.json({ url: entry.url });
    },
  );

  /**
   * @openapi
   * /plugins/{id}/passkey-steps/{ceremonyId}/options:
   *   post:
   *     summary: Start a plugin's WebAuthn step
   *     description: >
   *       The shell asks for the browser prompt options of a WebAuthn step
   *       (adding a passkey, proving a key) one of the plugin's screens wants.
   *       The plugin's backend makes them. Only for a signed-in session.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: ceremonyId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: A one use ticket, the step type and publicKey options.
   *       401:
   *         description: Not signed in with a session.
   *       404:
   *         description: The plugin has no such step.
   */
  router.post(
    "/:id/passkey-steps/:ceremonyId/options",
    authenticateJWT,
    (req: Request, res: Response) => runCeremonyStep(req, res, "options"),
  );

  /**
   * @openapi
   * /plugins/{id}/passkey-steps/{ceremonyId}/finish:
   *   post:
   *     summary: Finish a plugin's WebAuthn step
   *     description: >
   *       The shell sends the browser's answer with the ticket from the options
   *       call. The plugin's backend checks it and its answer goes back to the
   *       plugin's screen.
   *     tags:
   *       - Plugins
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: ceremonyId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: What the plugin's check returned.
   *       400:
   *         description: Bad browser answer.
   *       401:
   *         description: Not signed in with a session.
   *       410:
   *         description: The ticket expired, was used or belongs to someone else.
   */
  router.post(
    "/:id/passkey-steps/:ceremonyId/finish",
    authenticateJWT,
    (req: Request, res: Response) => runCeremonyStep(req, res, "finish"),
  );
}
