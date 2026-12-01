// Plugin management: what is installed, and enabling/disabling it.
//
// Distinct from plugin-api-routes.ts, which dispatches traffic INTO a running
// plugin. This is the control plane for the plugins themselves.

import type { AuthenticatedRequest } from "../../../types/index.js";
import express, { type Request, type Response } from "express";
import { databaseLogger } from "../../utils/logger.js";
import { AuthManager } from "../../utils/auth-manager.js";
import { PermissionManager } from "../../utils/permission-manager.js";
import {
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
} from "../repositories/factory.js";
import { getPluginRuntime } from "../../plugins/index.js";
import {
  isLegacyPluginApi,
  resolvePluginDesktopMode,
} from "@termix-ssh/plugin-sdk/manifest";
import { describePluginFrontend } from "../../plugins/assets.js";
import { readViewGrant } from "../../plugins/web-view-grants.js";
import {
  CeremonyError,
  finishCeremony,
  startCeremony,
} from "../../auth/webauthn-ceremonies.js";
import { isDefaultLookPlugin } from "../../plugins/bundled-index.js";
import { mayRunInSafeMode } from "../../plugins/safe-mode.js";
import { invalidatePluginPermissionCache } from "../../plugins/permissions.js";
import { getPluginPublicHttpRoutes } from "../../plugins/http.js";
import { getPluginPublicWsRoutes } from "../../plugins/ws.js";
import {
  isLinkedDesktop,
  MAX_UPLOAD_BYTES,
  PluginManageError,
} from "../../plugins/manage.js";
import {
  parsePluginChannel,
  readInstalledProvenance,
} from "../../plugins/registry-index.js";
import { RegistryError } from "../../plugins/registries.js";
import {
  pluginDocsUrl,
  pluginEnvVars,
  pluginFeatures,
  youtubeVideoId,
  type PluginEnvVar,
} from "../../plugins/manifest.js";
import {
  isPluginChoice,
  type PluginChoice,
} from "../../../types/plugin-onboarding.js";
import {
  findField,
  getAllSettings,
  setSetting,
  validateSettingsSave,
  type PluginSettingsScope,
} from "../../plugins/settings.js";
import { assertHostsUnlocked, sendHostLocked } from "../../hosts/locks.js";
import {
  getHoldSettings,
  holdIfNeeded,
  needsHold,
  registerHoldKind,
} from "../../auth/admin-holds.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../utils/audit-logger.js";
import type {
  PluginManifest,
  PluginSettingsField,
} from "@termix-ssh/plugin-sdk/manifest";

const router = express.Router();

/** A settings body is a flat object; an array or null is a client bug. */
function isPlainBody(body: unknown): body is Record<string, unknown> {
  return typeof body === "object" && body !== null && !Array.isArray(body);
}

const authManager = AuthManager.getInstance();
const authenticateJWT = authManager.createAuthMiddleware();
const permissionManager = PermissionManager.getInstance();
const requireManagePlugins = permissionManager.requirePermission(
  "admin.plugins.manage",
);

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
    const records = await createCurrentPluginRepository().listAll();
    const { loader } = getPluginRuntime();
    type GuestManifest = {
      contributes?: {
        guest?: boolean;
        guestViews?: string[];
        tabs?: unknown[];
        panels?: unknown[];
        actionSlots?: unknown[];
        uses?: unknown[];
      };
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    const guests = records.flatMap((record) => {
      if (record.state !== "enabled") return [];
      try {
        const manifest = JSON.parse(record.manifestJson) as GuestManifest;
        return manifest?.contributes?.guest === true
          ? [{ record, manifest }]
          : [];
      } catch {
        return [];
      }
    });
    // Only guest plugins load on a guest page, so a dependency that is not
    // one would block the plugin there for nothing.
    const guestIds = new Set(guests.map(({ record }) => record.id));
    const onlyGuests = (deps: Record<string, string> = {}) =>
      Object.fromEntries(
        Object.entries(deps).filter(([id]) => guestIds.has(id)),
      );
    const plugins = guests.map(({ record, manifest }) => {
      const loaded = loader.get(record.id);
      return {
        id: record.id,
        name: record.name,
        // Not before login: it tells a scanner which known bugs apply.
        version: "",
        enabled: true,
        state: loaded?.state ?? record.state,
        // The tab, panel and slot ids a guest page may register, which the
        // browser checks against the manifest. A guest view draws another
        // plugin's part through a slot, like a shared terminal or desktop.
        contributes: {
          guest: true,
          guestViews: manifest.contributes?.guestViews ?? [],
          tabs: manifest.contributes?.tabs ?? [],
          panels: manifest.contributes?.panels ?? [],
          actionSlots: manifest.contributes?.actionSlots ?? [],
          uses: manifest.contributes?.uses ?? [],
        },
        dependencies: onlyGuests(manifest.dependencies),
        optionalDependencies: onlyGuests(manifest.optionalDependencies),
        ...describePluginFrontend(loaded),
      };
    });
    res.json(plugins);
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

/** Enabled plugins with login or second-factor UI, without admin data. */
export async function listPreLoginPlugins(): Promise<
  Array<Record<string, unknown>>
> {
  const records = await createCurrentPluginRepository().listAll();
  const { loader } = getPluginRuntime();
  return records.flatMap((record) => {
    if (record.state !== "enabled") return [];
    const loaded = loader.get(record.id);
    if (loaded?.state !== "active") return [];
    let manifest: PluginManifest;
    try {
      manifest = JSON.parse(record.manifestJson) as PluginManifest;
    } catch {
      return [];
    }
    const auth = manifest?.contributes?.auth;
    const loginMethods = auth?.loginMethods ?? [];
    const secondFactors = auth?.secondFactors ?? [];
    if (loginMethods.length === 0 && secondFactors.length === 0) return [];
    return [
      {
        id: record.id,
        name: record.name,
        version: "",
        enabled: true,
        state: loaded.state,
        contributes: { auth: { loginMethods, secondFactors } },
        dependencies: manifest.dependencies ?? {},
        optionalDependencies: manifest.optionalDependencies ?? {},
        ...describePluginFrontend(loaded),
      },
    ];
  });
}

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
 *       off reports `state: "safe-mode"`.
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
      await import("../../plugins/download-tickets.js");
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
    const { hasCapability } = await import("../../plugins/permissions.js");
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
      await import("../../plugins/image-proxy.js");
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

const MAX_FRAME_TOKEN_IDS = 200;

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
      !ids.every((id) => typeof id === "string" && /^[a-z][a-z0-9-]*$/.test(id))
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

router.get("/", authenticateJWT, async (req: Request, res: Response) => {
  try {
    const userId = (req as AuthenticatedRequest).userId as string;
    const records = await createCurrentPluginRepository().listAll();
    const { loader } = getPluginRuntime();
    const live = new Map(loader.list().map((p) => [p.id, p]));

    const canManage = await permissionManager.hasPermission(
      userId,
      "admin.plugins.manage",
    );
    const linked = await isLinkedDesktop();
    const deviceOff = linked
      ? await (
          await import("../../sync/client/device-plugins.js")
        ).listDeviceOffPlugins()
      : new Set<string>();

    // One query for every plugin rather than one per plugin.
    const grantsByPlugin = new Map<string, string[]>();
    if (canManage) {
      const grants =
        await createCurrentPluginPermissionGrantRepository().listAll();
      for (const grant of grants) {
        const list = grantsByPlugin.get(grant.pluginId) ?? [];
        list.push(grant.capability);
        grantsByPlugin.set(grant.pluginId, list);
      }
    }

    const plugins = await Promise.all(
      records.map(async (record) => {
        const loaded = live.get(record.id);

        let contributes: unknown = null;
        let capabilities: string[] = [];
        let icon: string | undefined;
        let dependencies: Record<string, string> = {};
        let optionalDependencies: Record<string, string> = {};
        let description: string | undefined;
        let author: string | undefined;
        let repository: string | undefined;
        let videoId: string | undefined;
        let features: string[] = [];
        let docs: string | undefined;
        let env: PluginEnvVar[] = [];
        const engine: { api?: string; termix?: string } = {};
        let desktopMode: unknown = loaded
          ? resolvePluginDesktopMode(loaded.manifest)
          : undefined;
        try {
          const manifest = JSON.parse(record.manifestJson) as {
            contributes?: unknown;
            capabilities?: unknown;
            icon?: unknown;
            description?: unknown;
            author?: unknown;
            repository?: unknown;
            video?: unknown;
            features?: unknown;
            docs?: unknown;
            env?: unknown;
            dependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
            desktop?: unknown;
            runtime?: unknown;
            engine?: { api?: unknown; termix?: unknown };
          };
          if (typeof manifest?.engine?.api === "string") {
            engine.api = manifest.engine.api;
          }
          if (typeof manifest?.engine?.termix === "string") {
            engine.termix = manifest.engine.termix;
          }
          desktopMode = loaded
            ? resolvePluginDesktopMode(loaded.manifest)
            : (manifest?.desktop ??
              (manifest?.runtime === "desktop" ? "local" : undefined));
          contributes = manifest?.contributes ?? null;
          capabilities = Array.isArray(manifest?.capabilities)
            ? (manifest.capabilities as string[])
            : [];
          icon = typeof manifest?.icon === "string" ? manifest.icon : undefined;
          dependencies = manifest?.dependencies ?? {};
          optionalDependencies = manifest?.optionalDependencies ?? {};
          description =
            typeof manifest?.description === "string"
              ? manifest.description
              : undefined;
          const rawAuthor = manifest?.author as { name?: unknown } | undefined;
          author =
            typeof rawAuthor?.name === "string" ? rawAuthor.name : undefined;
          repository =
            typeof manifest?.repository === "string"
              ? manifest.repository
              : undefined;
          videoId = youtubeVideoId(manifest?.video) ?? undefined;
          features = pluginFeatures(manifest?.features);
          docs = pluginDocsUrl(manifest?.docs) ?? undefined;
          env = pluginEnvVars(manifest?.env);
        } catch {
          contributes = null;
        }

        const summary = {
          id: record.id,
          name: record.name,
          version: record.version,
          enabled: record.state === "enabled",
          state:
            record.state === "enabled" &&
            loaded?.state !== "active" &&
            !mayRunInSafeMode(record.id, loader.list())
              ? "safe-mode"
              : (loaded?.state ?? record.state),
          runsOnServer: linked && desktopMode === "server",
          engine,
          contributes,
          icon,
          dependencies,
          optionalDependencies,
          docs,
          videoId,
          repository,
          defaultLook: isDefaultLookPlugin(record.id),
          ...describePluginFrontend(loaded),
        };

        if (!canManage) {
          // The shell checks this declaration before opening the person's
          // WebAuthn prompt. The ceremony endpoint still checks the session.
          return capabilities.includes("auth:provide")
            ? { ...summary, capabilities: ["auth:provide"] }
            : summary;
        }

        const legacyApi = isLegacyPluginApi(engine.api ?? "");
        return {
          ...summary,
          // process: its own process. legacy: made for plugin API 1, which
          // no longer runs.
          isolation: legacyApi ? "legacy" : "process",
          tier: record.tier,
          source: record.source,
          registryId: record.registryId ?? null,
          autoUpdate: Boolean(record.autoUpdate),
          pinnedVersion: record.pinnedVersion ?? null,
          channel: record.channel ?? "stable",
          description,
          author,
          features,
          env,
          signedBy: loaded?.signedBy ?? null,
          provenance: readInstalledProvenance(loaded?.artifact),
          managedByServer: linked && (await isManagedByLinkedServer(record.id)),
          offOnThisDevice: linked && deviceOff.has(record.id),
          capabilities,
          grantedCapabilities: grantsByPlugin.get(record.id) ?? [],
          lastError: loaded?.lastError ?? record.lastError ?? null,
          publicRoutes: {
            http: getPluginPublicHttpRoutes(record.id),
            ws: getPluginPublicWsRoutes(record.id),
          },
        };
      }),
    );

    res.json(plugins);
  } catch (error) {
    databaseLogger.error(
      "Failed to list plugins",
      error instanceof Error ? error : new Error(String(error)),
      { operation: "plugin_list" },
    );
    res.status(500).json({ error: "Failed to list plugins" });
  }
});

async function isManagedByLinkedServer(pluginId: string): Promise<boolean> {
  if (!(await isLinkedDesktop())) return false;
  const { isServerManaged } = await import("../../sync/client/plugins.js");
  return isServerManaged(pluginId);
}

const SIGN_IN_CAPABILITIES = ["auth:provide", "auth:policy"];

function declaredCapabilities(manifestJson: string): string[] {
  try {
    const manifest = JSON.parse(manifestJson) as { capabilities?: unknown };
    return Array.isArray(manifest?.capabilities)
      ? (manifest.capabilities as unknown[]).filter(
          (item): item is string => typeof item === "string",
        )
      : [];
  } catch {
    return [];
  }
}

function pluginName(manifestJson: string, fallback: string): string {
  try {
    const name = (JSON.parse(manifestJson) as { name?: unknown }).name;
    return typeof name === "string" && name ? name : fallback;
  } catch {
    return fallback;
  }
}

/** Audit line for a change a held request applied after its wait. */
async function auditAppliedPluginChange(
  userId: string,
  action: string,
  pluginId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action,
    resourceType: "plugin",
    resourceId: pluginId,
    resourceName: pluginId,
    details: JSON.stringify({ ...details, afterWait: true }),
    success: true,
  }).catch(() => undefined);
}

for (const enabled of [true, false]) {
  registerHoldKind(enabled ? "plugin_enable" : "plugin_disable", {
    apply: async (payload, requesterId) => {
      const pluginId = String(payload.pluginId);
      const { setPluginState } = await import("../../plugins/manage.js");
      const result = await setPluginState(pluginId, enabled);
      await auditAppliedPluginChange(
        requesterId,
        enabled ? "enable_plugin" : "disable_plugin",
        pluginId,
        { enable: result.enable, disable: result.disable },
      );
    },
  });
}

registerHoldKind("plugin_grant", {
  apply: async (payload, requesterId) => {
    const pluginId = String(payload.pluginId);
    const record = await createCurrentPluginRepository().findById(pluginId);
    if (!record) throw new Error("The plugin is no longer installed");
    const declared = declaredCapabilities(record.manifestJson);
    const wanted = Array.isArray(payload.capabilities)
      ? (payload.capabilities as unknown[]).map(String)
      : [];
    const grantRepository = createCurrentPluginPermissionGrantRepository();
    for (const capability of wanted) {
      if (!declared.includes(capability)) continue;
      if (await grantRepository.findGrant(pluginId, capability)) continue;
      await grantRepository.grant({
        pluginId,
        capability,
        grantedBy: requesterId,
      });
      await auditAppliedPluginChange(
        requesterId,
        "grant_plugin_capability",
        pluginId,
        { capability },
      );
    }
    invalidatePluginPermissionCache(pluginId);
    // Restart it so anything it set up at start sees the new access.
    if (record.state === "enabled") {
      const { deactivatePlugin, activatePlugin } =
        await import("../../plugins/index.js");
      await deactivatePlugin(pluginId).catch(() => undefined);
      await activatePlugin(pluginId);
    }
  },
});

async function auditPluginAction(
  req: Request,
  action: string,
  pluginId: string,
  details: Record<string, unknown> = {},
  resourceType = "plugin",
): Promise<void> {
  const userId = (req as AuthenticatedRequest).userId as string;
  const { ipAddress, userAgent } = getRequestMeta(req);
  try {
    await logAudit({
      userId,
      username: await getAuditUsername(userId),
      action,
      resourceType,
      resourceId: pluginId,
      resourceName: pluginId,
      details: JSON.stringify(details),
      ipAddress,
      userAgent,
      success: true,
    });
  } catch {
    // An audit failure must not undo a change that already happened.
  }
}

function sendManageError(
  res: Response,
  error: unknown,
  fallback: string,
  operation: string,
): void {
  if (error instanceof PluginManageError || error instanceof RegistryError) {
    res.status(error.status).json({
      error: error.message,
      code: error.code,
      ...(error.details ?? {}),
    });
    return;
  }
  databaseLogger.error(
    fallback,
    error instanceof Error ? error : new Error(String(error)),
    { operation },
  );
  res.status(500).json({ error: fallback });
}

async function refuseOnLinkedDesktop(res: Response): Promise<boolean> {
  const { isLinkedDesktop } = await import("../../plugins/manage.js");
  if (!(await isLinkedDesktop())) return false;
  res.status(409).json({
    error: "Plugins on a linked desktop are managed by the server",
    code: "MANAGED_BY_SERVER",
  });
  return true;
}

/**
 * @openapi
 * /plugins/onboarding:
 *   get:
 *     summary: List plugins for the onboarding plugin picker
 *     description: Every installed plugin with its category, hard dependencies, current state and the onboarding defaults from the bundled index (recommended, consent). pending is true on a fresh install until an admin confirms the picker. managedByLinkedServer is true on a desktop linked to a server, where the picker is not shown.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: The picker's plugin list.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       500:
 *         description: The list could not be read.
 */
router.get(
  "/onboarding",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    try {
      const { describeOnboardingPlugins } =
        await import("../../plugins/onboarding.js");
      res.json(await describeOnboardingPlugins());
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to list plugins for onboarding",
        "plugin_onboarding_list",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/processes:
 *   get:
 *     summary: Memory used by Termix and each plugin process
 *     description: Every plugin process with its state, why it stays up (null when it stops when idle), what keeps an idle capable one up for now (busy) and its resident memory while it runs, plus Termix's own memory, the total, and the memory limit of the container or machine. low is true when the total is past 80% of the limit.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: The memory report.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       500:
 *         description: The report could not be built.
 */
router.get(
  "/processes",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    try {
      const { currentMemoryReport } =
        await import("../../plugins/sandbox/memory.js");
      res.setHeader("Cache-Control", "no-store");
      res.json(await currentMemoryReport());
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read plugin memory",
        "plugin_processes",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/update-check:
 *   get:
 *     summary: Plugins the next Termix release would turn off
 *     description: Looks up the newest Termix release on this instance's channel and lists the installed plugins that would not load on it, so an admin can update them first. reason api means the plugin was made for plugin API 1, reason termix means its engine.termix range leaves that version out (needs says which range it asks for). version is null when no newer release is known.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: The newest version and the plugins it would turn off.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       500:
 *         description: The check could not run.
 */
router.get(
  "/update-check",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    try {
      const { getLocalVersion } = await import("../../utils/app-version.js");
      const { fetchLatestRelease, updateStatus } =
        await import("../../utils/latest-release.js");
      const { getCoreChannel } =
        await import("../../updates/update-channel.js");
      const { pluginsBlockedOn } =
        await import("../../plugins/update-impact.js");
      const local = getLocalVersion();
      const latest = local
        ? await fetchLatestRelease(await getCoreChannel(local))
        : null;
      if (
        !local ||
        !latest ||
        updateStatus(local, latest.version) !== "requires_update"
      ) {
        return res.json({ version: null, blocked: [] });
      }
      const installed = [];
      for (const record of await createCurrentPluginRepository().listAll()) {
        try {
          installed.push({
            id: record.id,
            enabled: record.state === "enabled",
            manifest: JSON.parse(record.manifestJson),
          });
        } catch {
          // A record without a readable manifest can't load anyway.
        }
      }
      res.json({
        version: latest.version,
        blocked: pluginsBlockedOn(latest.version, installed),
      });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to check plugins against the next release",
        "plugin_update_check",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/onboarding/apply:
 *   post:
 *     summary: Apply the onboarding plugin picker
 *     description: Sets every listed plugin to enabled, disabled or removed in one pass. Choices are first raised so that every kept plugin still has its hard dependencies (the adjustments list says which and why). Enabling runs dependencies first, disabling and removing run dependents first, and one plugin failing does not stop the rest. Removing a bundled plugin deletes it and its data; it can be reinstalled from the registry later. Clears the fresh-install pending flag. With dryRun nothing changes and the response lists what would. On a linked desktop, locally managed plugins require version and capabilities matching the reviewed manifest when enabling.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [choices]
 *             properties:
 *               choices:
 *                 type: object
 *                 additionalProperties:
 *                   type: string
 *                   enum: [enabled, disabled, remove]
 *               dryRun:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: What was enabled, disabled, removed or failed.
 *       400:
 *         description: The choices are not valid.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: Plugins on a linked desktop are managed by the server.
 *       500:
 *         description: The choices could not be applied.
 */
router.post(
  "/onboarding/apply",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const { choices, dryRun } = req.body ?? {};
    if (
      !choices ||
      typeof choices !== "object" ||
      Array.isArray(choices) ||
      !Object.values(choices).every(isPluginChoice) ||
      (dryRun !== undefined && typeof dryRun !== "boolean")
    ) {
      res.status(400).json({ error: "Invalid plugin choices" });
      return;
    }
    if (!dryRun && (await refuseOnLinkedDesktop(res))) return;

    try {
      const { applyOnboardingChoices } =
        await import("../../plugins/onboarding.js");
      const result = await applyOnboardingChoices(
        choices as Record<string, PluginChoice>,
        { dryRun: dryRun === true },
      );
      if (!dryRun) {
        for (const id of result.enabled) {
          await auditPluginAction(req, "enable_plugin", id, {
            via: "onboarding",
          });
        }
        for (const id of result.disabled) {
          await auditPluginAction(req, "disable_plugin", id, {
            via: "onboarding",
          });
        }
        for (const id of result.removed) {
          await auditPluginAction(req, "uninstall_plugin", id, {
            via: "onboarding",
          });
        }
      }
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to apply plugin choices",
        "plugin_onboarding_apply",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/registries:
 *   get:
 *     summary: List the plugin registries
 *     description: The official registry, which is always on, the community registry and whether it is on, and every custom registry an admin added with its pinned key fingerprint.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: The registries.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 */
router.get(
  "/registries",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    try {
      const { readRegistriesConfig } =
        await import("../../plugins/registries.js");
      const { officialSource, communitySource } =
        await import("../../plugins/registry-index.js");
      const config = await readRegistriesConfig();
      res.json({
        managedByServer: await isLinkedDesktop(),
        official: { id: "official", url: officialSource().url },
        community: {
          id: "community",
          url: communitySource().url,
          enabled: config.community.enabled,
        },
        custom: config.custom.map((entry) => ({
          id: entry.id,
          name: entry.name,
          url: entry.url,
          keyId: entry.keyId,
          enabled: entry.enabled,
          addedAt: entry.addedAt,
        })),
      });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read plugin registries",
        "plugin_registry",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/registries/preview:
 *   post:
 *     summary: Read a registry index before adding it
 *     description: Fetches the index at url and returns its name, the id it would get, how many plugins it lists and the fingerprint of the key it signs with. Nothing is saved. The index must list a publicKey.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - url
 *             properties:
 *               url:
 *                 type: string
 *     responses:
 *       200:
 *         description: What the registry would be added as.
 *       400:
 *         description: Not an https URL, or the index has no publicKey.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: The registry is already added.
 *       502:
 *         description: The index could not be read.
 */
router.post(
  "/registries/preview",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { previewRegistry } = await import("../../plugins/registries.js");
      res.json(await previewRegistry(req.body?.url));
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read the registry",
        "plugin_registry",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/registries:
 *   post:
 *     summary: Add a custom plugin registry
 *     description: Reads the index again and pins the key it names. keyId must be the fingerprint the preview showed, otherwise the answer is 409 KEY_MISMATCH and nothing is saved. Every plugin installed from it must be signed by that key.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - url
 *               - keyId
 *             properties:
 *               url:
 *                 type: string
 *               keyId:
 *                 type: string
 *     responses:
 *       200:
 *         description: The added registry.
 *       400:
 *         description: Not an https URL, no publicKey, or too many registries.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: Already added, or the key changed since the preview.
 *       502:
 *         description: The index could not be read.
 */
router.post(
  "/registries",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { addRegistry } = await import("../../plugins/registries.js");
      const entry = await addRegistry(req.body?.url, req.body?.keyId);
      await auditPluginAction(
        req,
        "add_plugin_registry",
        entry.id,
        { url: entry.url, keyId: entry.keyId },
        "plugin_registry",
      );
      res.json({
        id: entry.id,
        name: entry.name,
        url: entry.url,
        keyId: entry.keyId,
        enabled: entry.enabled,
        addedAt: entry.addedAt,
      });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to add the registry",
        "plugin_registry",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/registries/{id}:
 *   patch:
 *     summary: Turn a plugin registry on or off
 *     description: Works for community and custom registries. Plugins already installed from a registry that is off keep running but get no updates.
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
 *             required:
 *               - enabled
 *             properties:
 *               enabled:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: The registry was changed.
 *       400:
 *         description: Invalid body, or the official registry.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such registry.
 */
router.patch(
  "/registries/:id",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const id = String(req.params.id);
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { setRegistryEnabled } =
        await import("../../plugins/registries.js");
      await setRegistryEnabled(id, enabled);
      await auditPluginAction(
        req,
        enabled ? "enable_plugin_registry" : "disable_plugin_registry",
        id,
        {},
        "plugin_registry",
      );
      res.json({ id, enabled });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to change the registry",
        "plugin_registry",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/registries/{id}:
 *   delete:
 *     summary: Remove a custom plugin registry
 *     description: Refused with 409 REGISTRY_IN_USE while plugins installed from it remain, since its key has to stay trusted for them to load.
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
 *         description: The registry was removed.
 *       400:
 *         description: Official and community can only be turned off.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such registry.
 *       409:
 *         description: Plugins from it are still installed.
 */
router.delete(
  "/registries/:id",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const id = String(req.params.id);
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { removeRegistry } = await import("../../plugins/registries.js");
      await removeRegistry(id);
      await auditPluginAction(
        req,
        "remove_plugin_registry",
        id,
        {},
        "plugin_registry",
      );
      res.json({ id });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to remove the registry",
        "plugin_registry",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/state:
 *   patch:
 *     summary: Enable or disable a plugin
 *     description: Persists the new state and starts or stops the plugin immediately. Disabling releases everything the plugin owns, including any port it was listening on. Enabling also starts any installed hard dependency that is off, and disabling also stops the running plugins that depend on it. With dryRun nothing changes and the response lists what would. On a linked desktop, locally managed plugins require version and capabilities matching the reviewed manifest when enabling.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: query
 *         name: dryRun
 *         schema:
 *           type: boolean
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               enabled:
 *                 type: boolean
 *               version:
 *                 type: string
 *               capabilities:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: The plugin's new state.
 *       400:
 *         description: Invalid request body.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 *       409:
 *         description: This desktop is linked to a server, which decides whether the plugin runs (it may only turn a plugin off for itself, and back on), or safe mode is on and the plugin is not a layout or theme.
 */
router.patch(
  "/:id/state",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const { enabled } = req.body ?? {};

    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }

    try {
      const record = await createCurrentPluginRepository().findById(pluginId);
      if (!record) {
        res.status(404).json({ error: "Plugin not found" });
        return;
      }

      const { planStateChange, setPluginState } =
        await import("../../plugins/manage.js");

      // A linked desktop runs what its server runs, but may turn a plugin
      // off for itself only. Sync then leaves it off here.
      if (await isManagedByLinkedServer(pluginId)) {
        const device = await import("../../sync/client/device-plugins.js");
        const loaded = getPluginRuntime().loader.get(pluginId);
        const offHere = await device.isDeviceOffPlugin(pluginId);
        const allowed = enabled
          ? offHere
          : !!loaded && device.mayTurnOffOnDevice(loaded.manifest);
        if (!allowed) {
          res.status(409).json({
            error: "Managed by the linked server",
            code: "MANAGED_BY_SERVER",
          });
          return;
        }
        if (req.query.dryRun === "1" || req.query.dryRun === "true") {
          res.json({
            id: pluginId,
            enabled,
            ...(await planStateChange(pluginId, enabled)),
          });
          return;
        }
        const result = await setPluginState(pluginId, enabled);
        await device.setDeviceOffPlugins(
          enabled ? [pluginId] : [pluginId, ...result.disable],
          !enabled,
        );
        await auditPluginAction(
          req,
          enabled ? "enable_plugin" : "disable_plugin",
          pluginId,
          { enable: result.enable, disable: result.disable, device: true },
        );
        res.json(result);
        return;
      }

      const isDryRun = req.query.dryRun === "1" || req.query.dryRun === "true";
      const declared = declaredCapabilities(record.manifestJson);
      const heldReason = enabled
        ? needsHold(declared).length > 0
        : declared.some((capability) =>
            SIGN_IN_CAPABILITIES.includes(capability),
          );
      if (
        !isDryRun &&
        heldReason &&
        (await holdIfNeeded(req, res, {
          kind: enabled ? "plugin_enable" : "plugin_disable",
          payload: { pluginId },
          summary: `${enabled ? "turn on" : "turn off"} the plugin ${pluginName(record.manifestJson, pluginId)}`,
          requesterId: (req as AuthenticatedRequest).userId as string,
        }))
      ) {
        return;
      }

      if (isDryRun) {
        res.json({
          id: pluginId,
          enabled,
          ...(await planStateChange(pluginId, enabled)),
        });
        return;
      }

      let result;
      if (enabled && (await isLinkedDesktop())) {
        const version = readVersion(req.body);
        const capabilities = readCapabilities(req.body);
        if (version === null || capabilities === null) {
          res
            .status(400)
            .json({ error: "Invalid plugin version or capabilities" });
          return;
        }
        const { enablePluginWithConsent } =
          await import("../../plugins/manage.js");
        result = await enablePluginWithConsent(pluginId, {
          version,
          capabilities,
          userId: (req as AuthenticatedRequest).userId as string,
        });
      } else {
        result = await setPluginState(pluginId, enabled);
      }
      await auditPluginAction(
        req,
        enabled ? "enable_plugin" : "disable_plugin",
        pluginId,
        {
          enable: result.enable,
          disable: result.disable,
        },
      );

      databaseLogger.info(
        `Plugin ${pluginId} ${enabled ? "enabled" : "disabled"}`,
        { operation: "plugin_state_change", pluginId },
      );

      res.json({ id: pluginId, enabled, ...result });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to change plugin state",
        "plugin_state_change",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/retry:
 *   post:
 *     summary: Start a plugin again after it failed
 *     description: >
 *       Clears the plugin's error budget and activates it. Use after fixing
 *       whatever made it fail, such as installing a missing dependency or
 *       freeing a port it needs.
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
 *         description: The plugin's state after the attempt.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin, or it is not on disk.
 *       409:
 *         description: Safe mode is on and the plugin is not a layout or theme.
 *       500:
 *         description: The plugin failed to start again.
 */
router.post(
  "/:id/retry",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);

    try {
      const repository = createCurrentPluginRepository();
      const record = await repository.findById(pluginId);
      if (!record) {
        res.status(404).json({ error: "Plugin not found" });
        return;
      }

      const { loader } = getPluginRuntime();
      if (!loader.get(pluginId)) {
        res.status(404).json({ error: "Plugin is not present on disk" });
        return;
      }
      if (!mayRunInSafeMode(pluginId, loader.list())) {
        res.status(409).json({
          error: "Safe mode is on, so only layout and theme plugins can start",
          code: "SAFE_MODE",
        });
        return;
      }

      await repository.update(pluginId, {
        state: "enabled",
        lastError: null,
      });
      await loader.retry(pluginId);

      databaseLogger.info(`Plugin ${pluginId} restarted`, {
        operation: "plugin_retry",
        pluginId,
      });

      res.json({ id: pluginId, state: loader.get(pluginId)?.state });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      databaseLogger.error(
        `Failed to retry plugin ${pluginId}`,
        error instanceof Error ? error : new Error(message),
        { operation: "plugin_retry" },
      );

      try {
        await createCurrentPluginRepository().update(pluginId, {
          state: "failed",
          lastError: message,
        });
      } catch {
        // Reporting the failure must not mask it.
      }

      res.status(500).json({ error: "Failed to start the plugin" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/grants:
 *   post:
 *     summary: Grant a plugin one of its manifest-declared capabilities
 *     description: >
 *       The grant is install-wide, not per-user: it unlocks the capability for
 *       the plugin as a whole. What each call then does with the capability
 *       (e.g. whose hosts ctx.hosts.list() returns) is still scoped to
 *       whichever user's request triggered it.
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
 *             properties:
 *               capability:
 *                 type: string
 *     responses:
 *       200:
 *         description: The capability is now granted.
 *       400:
 *         description: The capability is not declared in the plugin's manifest.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.post(
  "/:id/grants",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId as string;
    const pluginId = String(req.params.id);
    const { capability } = req.body ?? {};

    if (typeof capability !== "string" || !capability) {
      res.status(400).json({ error: "capability is required" });
      return;
    }

    try {
      const repository = createCurrentPluginRepository();
      const record = await repository.findById(pluginId);
      if (!record) {
        res.status(404).json({ error: "Plugin not found" });
        return;
      }

      let declared: string[] = [];
      try {
        const manifest = JSON.parse(record.manifestJson) as {
          capabilities?: unknown;
        };
        declared = Array.isArray(manifest?.capabilities)
          ? (manifest.capabilities as string[])
          : [];
      } catch {
        declared = [];
      }

      if (!declared.includes(capability)) {
        res.status(400).json({
          error: "This capability is not declared in the plugin's manifest",
        });
        return;
      }

      const grantRepository = createCurrentPluginPermissionGrantRepository();
      const existing = await grantRepository.findGrant(pluginId, capability);
      if (
        !existing &&
        needsHold([capability]).length > 0 &&
        (await holdIfNeeded(req, res, {
          kind: "plugin_grant",
          payload: { pluginId, capabilities: [capability] },
          summary: `give the plugin ${pluginName(record.manifestJson, pluginId)} ${capability}`,
          requesterId: userId,
        }))
      ) {
        return;
      }
      if (!existing) {
        await grantRepository.grant({
          pluginId,
          capability,
          grantedBy: userId,
        });
        invalidatePluginPermissionCache(pluginId);
        await auditPluginAction(req, "grant_plugin_capability", pluginId, {
          capability,
        });
      }

      databaseLogger.info(`Granted ${capability} to plugin ${pluginId}`, {
        operation: "plugin_grant",
        pluginId,
      });

      res.json({ id: pluginId, capability, granted: true });
    } catch (error) {
      databaseLogger.error(
        `Failed to grant ${capability} to plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_grant" },
      );
      res.status(500).json({ error: "Failed to grant the capability" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/grants/{capability}:
 *   delete:
 *     summary: Revoke a previously granted plugin capability
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: capability
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: The capability is no longer granted.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin, or the capability was not granted.
 */
router.delete(
  "/:id/grants/:capability",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const capability = String(req.params.capability);

    try {
      const revoked =
        await createCurrentPluginPermissionGrantRepository().revoke(
          pluginId,
          capability,
        );
      if (!revoked) {
        res.status(404).json({ error: "That capability was not granted" });
        return;
      }
      invalidatePluginPermissionCache(pluginId);
      await auditPluginAction(req, "revoke_plugin_capability", pluginId, {
        capability,
      });

      databaseLogger.info(`Revoked ${capability} from plugin ${pluginId}`, {
        operation: "plugin_grant_revoke",
        pluginId,
      });

      res.json({ id: pluginId, capability, granted: false });
    } catch (error) {
      databaseLogger.error(
        `Failed to revoke ${capability} from plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_grant_revoke" },
      );
      res.status(500).json({ error: "Failed to revoke the capability" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/data:
 *   delete:
 *     summary: Delete everything a plugin stores
 *     description: Drops every table under the plugin's prefix and clears its key/value state, settings and secrets, migration ledger and files. Role permissions stay, and the capabilities the admin agreed to are granted again. The plugin stays installed but is switched off, so nothing is writing while its tables go. It cannot be undone.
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
 *         description: What was removed.
 *       404:
 *         description: No such plugin.
 *       500:
 *         description: Failed to remove the plugin's data.
 */
router.delete(
  "/:id/data",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId;

    try {
      const record = await createCurrentPluginRepository().findById(pluginId);
      if (!record) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      if (await isManagedByLinkedServer(pluginId)) {
        res.status(409).json({
          error: "Managed by the linked server",
          code: "MANAGED_BY_SERVER",
        });
        return;
      }

      // The plugin is stopped first: dropping a table out from under a
      // running plugin turns its next query into an error.
      const { deletePluginData } = await import("../../plugins/manage.js");
      const removed = await deletePluginData(pluginId, userId ?? null);

      databaseLogger.warn(`Removed all data for plugin ${pluginId}`, {
        operation: "plugin_remove_data",
        pluginId,
        userId,
        tables: removed.tables.length,
        kvKeys: removed.kvKeys,
      });
      await auditPluginAction(req, "delete_plugin_data", pluginId, {
        tables: removed.tables.length,
        kvKeys: removed.kvKeys,
      });

      res.json({ id: pluginId, removed });
    } catch (error) {
      databaseLogger.error(
        `Failed to remove data for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_remove_data" },
      );
      res.status(500).json({ error: "Failed to remove the plugin's data" });
    }
  },
);

/**
 * Loads a plugin's manifest for the settings routes.
 *
 * Read from the loader rather than the database row so the fields a request is
 * validated against are the ones the running build declares.
 */
async function loadManifestForSettings(
  pluginId: string,
): Promise<PluginManifest | null> {
  const { loader } = getPluginRuntime();
  const live = loader.get(pluginId);
  if (live?.manifest) return live.manifest;

  const record = await createCurrentPluginRepository().findById(pluginId);
  if (!record) return null;
  try {
    return JSON.parse(record.manifestJson) as PluginManifest;
  } catch {
    return null;
  }
}

/** Whether the caller may write a given field. See settings-access.ts. */
async function canWriteField(
  userId: string,
  manifest: PluginManifest,
  scope: PluginSettingsScope,
  field: PluginSettingsField,
): Promise<boolean> {
  const { canWriteSettingField } =
    await import("../../plugins/settings-access.js");
  return canWriteSettingField(userId, manifest, scope, field);
}

/** Applies a body of values to one scope, collecting per-field errors. */
async function applySettings(
  userId: string,
  manifest: PluginManifest,
  scope: PluginSettingsScope,
  scopeId: string | null,
  body: Record<string, unknown>,
  options: { isHostOwner?: boolean } = {},
): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};

  for (const [key] of Object.entries(body)) {
    const field = findField(manifest, scope, key);
    if (!field) {
      errors[key] = "Not a settings field this plugin declares";
      continue;
    }
    if (!(await canWriteField(userId, manifest, scope, field))) {
      errors[key] = "You do not have permission to change this setting";
      continue;
    }
    if (scope === "host" && field.ownerOnly && !options.isHostOwner) {
      errors[key] = "Only the host's owner can change this setting";
    }
  }
  if (Object.keys(errors).length > 0) return errors;

  // The plugin's own checks see the whole save before anything is written.
  const rejected = await validateSettingsSave(
    manifest.id,
    scope,
    scopeId,
    body,
  );
  if (Object.keys(rejected).length > 0) return rejected;

  for (const [key, value] of Object.entries(body)) {
    const error = await setSetting(manifest, scope, scopeId, key, value);
    if (error) errors[key] = error;
  }

  return errors;
}

/**
 * @openapi
 * /plugins/{id}/settings/admin:
 *   get:
 *     summary: Read a plugin's install-wide settings
 *     description: >
 *       Returns every admin-scope field the plugin declares, with stored values
 *       over declared defaults. Secret fields come back as { set: boolean } and
 *       never carry their value, so a browser can render "configured" without
 *       ever holding the secret.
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
 *         description: The plugin's admin settings.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.get(
  "/:id/settings/admin",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }
      const values = await getAllSettings(manifest, "admin", null, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to read admin settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_read" },
      );
      res.status(500).json({ error: "Failed to read the plugin's settings" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/settings/admin:
 *   put:
 *     summary: Update a plugin's install-wide settings
 *     description: >
 *       Writes the given keys. Every value is validated against the field the
 *       manifest declares, and a key the manifest never declared is rejected
 *       rather than stored. Validation failures come back per field so a form
 *       can show every problem at once. Sending a secret field back as
 *       { set: true } leaves the stored value alone, so saving a form does not
 *       clear a key it was never shown.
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
 *     responses:
 *       200:
 *         description: The updated settings.
 *       400:
 *         description: One or more fields were rejected.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.put(
  "/:id/settings/admin",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId as string;

    if (!isPlainBody(req.body)) {
      res.status(400).json({ error: "Body must be an object of settings" });
      return;
    }

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      const errors = await applySettings(
        userId,
        manifest,
        "admin",
        null,
        req.body,
      );
      if (Object.keys(errors).length > 0) {
        res.status(400).json({ error: "Some settings were rejected", errors });
        return;
      }

      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId,
        username: await getAuditUsername(userId),
        action: "update_plugin_settings",
        resourceType: "setting",
        resourceId: pluginId,
        resourceName: manifest.name,
        // Keys only: a value here could be the secret we just encrypted.
        details: JSON.stringify({
          scope: "admin",
          keys: Object.keys(req.body),
        }),
        ipAddress,
        userAgent,
        success: true,
      });

      const values = await getAllSettings(manifest, "admin", null, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to update admin settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_write" },
      );
      res.status(500).json({ error: "Failed to update the plugin's settings" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/settings/user:
 *   get:
 *     summary: Read the caller's own settings for a plugin
 *     description: Returns every user-scope field the plugin declares for the authenticated user. The scope is always the caller, never a user id from the request.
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
 *         description: The caller's settings for this plugin.
 *       404:
 *         description: No such plugin.
 */
router.get(
  "/:id/settings/user",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId as string;

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }
      const values = await getAllSettings(manifest, "user", userId, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to read user settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_read" },
      );
      res.status(500).json({ error: "Failed to read the plugin's settings" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/settings/user:
 *   put:
 *     summary: Update the caller's own settings for a plugin
 *     description: Writes user-scope values for the authenticated user. The scope is always the caller, so one user can never write another's settings.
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
 *     responses:
 *       200:
 *         description: The updated settings.
 *       400:
 *         description: One or more fields were rejected.
 *       404:
 *         description: No such plugin.
 */
router.put(
  "/:id/settings/user",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId as string;

    if (!isPlainBody(req.body)) {
      res.status(400).json({ error: "Body must be an object of settings" });
      return;
    }

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      const errors = await applySettings(
        userId,
        manifest,
        "user",
        userId,
        req.body,
      );
      if (Object.keys(errors).length > 0) {
        res.status(400).json({ error: "Some settings were rejected", errors });
        return;
      }

      const values = await getAllSettings(manifest, "user", userId, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to update user settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_write" },
      );
      res.status(500).json({ error: "Failed to update the plugin's settings" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/settings/host/{hostId}:
 *   get:
 *     summary: Read a plugin's settings for one host
 *     description: Returns every host-scope field the plugin declares for that host. Requires edit access to the host, the same check the host editor itself uses.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: hostId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: The plugin's settings for that host.
 *       400:
 *         description: Invalid host id.
 *       403:
 *         description: No edit access to that host.
 *       404:
 *         description: No such plugin.
 */
router.get(
  "/:id/settings/host/:hostId",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId as string;
    const hostId = Number(req.params.hostId);

    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({ error: "Invalid host ID" });
      return;
    }

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      const access = await permissionManager.canAccessHost(
        userId,
        hostId,
        "edit",
      );
      if (!access.hasAccess) {
        res.status(403).json({ error: "Access denied to host" });
        return;
      }

      const values = await getAllSettings(manifest, "host", hostId, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, hostId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to read host settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_read" },
      );
      res.status(500).json({ error: "Failed to read the plugin's settings" });
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/settings/host/{hostId}:
 *   put:
 *     summary: Update a plugin's settings for one host
 *     description: Writes host-scope values. Requires edit access to the host, so a user who may only connect to a shared host cannot change how a plugin treats it. A value written here becomes the host's own rather than following the host defaults; list keys in `_inherit` to hand them back to the defaults.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *       - in: path
 *         name: hostId
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *     responses:
 *       200:
 *         description: The updated settings.
 *       400:
 *         description: Invalid host id, or one or more fields were rejected.
 *       403:
 *         description: No edit access to that host.
 *       404:
 *         description: No such plugin.
 */
router.put(
  "/:id/settings/host/:hostId",
  authenticateJWT,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const userId = (req as AuthenticatedRequest).userId as string;
    const hostId = Number(req.params.hostId);

    if (!Number.isInteger(hostId) || hostId <= 0) {
      res.status(400).json({ error: "Invalid host ID" });
      return;
    }
    if (!isPlainBody(req.body)) {
      res.status(400).json({ error: "Body must be an object of settings" });
      return;
    }

    try {
      const manifest = await loadManifestForSettings(pluginId);
      if (!manifest) {
        res.status(404).json({ error: "No such plugin" });
        return;
      }

      const access = await permissionManager.canAccessHost(
        userId,
        hostId,
        "edit",
      );
      if (!access.hasAccess) {
        res.status(403).json({ error: "Access denied to host" });
        return;
      }

      const { _inherit: inheritRaw, ...written } = req.body as Record<
        string,
        unknown
      >;
      const inherit = Array.isArray(inheritRaw)
        ? inheritRaw.filter((key): key is string => typeof key === "string")
        : [];
      // A managed host keeps its settings; only personal ones stay per user.
      const changesShared = [...Object.keys(written), ...inherit].some(
        (key) => !findField(manifest, "host", key)?.personal,
      );
      if (changesShared) {
        try {
          assertHostsUnlocked([hostId]);
        } catch (error) {
          if (sendHostLocked(res, error)) return;
          throw error;
        }
      }
      const errors = await applySettings(
        userId,
        manifest,
        "host",
        String(hostId),
        written,
        { isHostOwner: access.isOwner === true },
      );
      if (Object.keys(errors).length > 0) {
        res.status(400).json({ error: "Some settings were rejected", errors });
        return;
      }
      const { touchHost } = await import("./host-plugin-settings.js");
      await touchHost(hostId);
      // A value set here is the host's own; a key in _inherit follows the
      // host defaults again.
      const { changeHostOverrides } =
        await import("../../hosts/defaults/overrides.js");
      await changeHostOverrides([hostId], {
        own: Object.keys(written).map((key) => [pluginId, key]),
        inherit: inherit.map((key) => [pluginId, key]),
      });

      const values = await getAllSettings(manifest, "host", hostId, {
        redactSecrets: true,
      });
      res.json({ id: pluginId, hostId, values });
    } catch (error) {
      databaseLogger.error(
        `Failed to update host settings for plugin ${pluginId}`,
        error instanceof Error ? error : new Error(String(error)),
        { operation: "plugin_settings_write" },
      );
      res.status(500).json({ error: "Failed to update the plugin's settings" });
    }
  },
);

const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** The consented capability list, or null when the body is malformed. */
function readCapabilities(body: unknown): string[] | undefined | null {
  const value = (body as { capabilities?: unknown } | undefined)?.capabilities;
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > 200 ||
    !value.every((c) => typeof c === "string" && c.length <= 128)
  ) {
    return null;
  }
  return value as string[];
}

function readVersion(body: unknown): string | undefined | null {
  const version = (body as { version?: unknown } | undefined)?.version;
  if (version === undefined || version === null || version === "") {
    return undefined;
  }
  return typeof version === "string" && version.length <= 64 ? version : null;
}

/**
 * @openapi
 * /plugins/registry:
 *   get:
 *     summary: List the plugins in every registry that is on
 *     description: >
 *       Fetches the index of every registry that is on (each cached for 15
 *       minutes unless refresh is set), with each one's status under
 *       registries, and merges them with what is installed here: the
 *       installed version, the newest release this build can run, whether an
 *       update asks for new capabilities, and the pin and auto-update choices.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: query
 *         name: refresh
 *         schema:
 *           type: boolean
 *     responses:
 *       200:
 *         description: The registry listing.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       502:
 *         description: The registry could not be reached.
 */
router.get(
  "/registry",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    try {
      const { listRegistry } = await import("../../plugins/manage.js");
      const force = req.query.refresh === "1" || req.query.refresh === "true";
      res.json(await listRegistry({ force }));
    } catch (error) {
      databaseLogger.warn("Plugin registry fetch failed", {
        operation: "plugin_registry",
        error: error instanceof Error ? error.message : String(error),
      });
      res.status(502).json({
        error: "Could not reach the plugin registry",
        code: "REGISTRY_UNREACHABLE",
      });
    }
  },
);

/**
 * @openapi
 * /plugins/update-all:
 *   post:
 *     summary: Update every plugin that has a newer release
 *     description: Skips pinned plugins and any update that asks for new capabilities, which are returned under needsReview for the admin to look at one by one.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: What was updated, what needs review and what failed.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: This desktop is linked to a server, which manages its plugins.
 */
router.post(
  "/update-all",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { updateAllPlugins } = await import("../../plugins/manage.js");
      const userId = (req as AuthenticatedRequest).userId as string;
      const result = await updateAllPlugins({ userId });
      for (const done of result.updated) {
        await auditPluginAction(req, "update_plugin", done.id, {
          version: done.version,
        });
      }
      res.json(result);
    } catch (error) {
      sendManageError(res, error, "Failed to update plugins", "plugin_update");
    }
  },
);

/**
 * @openapi
 * /plugins/channel:
 *   post:
 *     summary: Move every installed plugin to one update channel
 *     description: Sets the channel on every installed plugin. Nothing is installed here; the next update check offers what the channel allows. Going back to stable never downgrades a plugin that is on a beta.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [channel]
 *             properties:
 *               channel:
 *                 type: string
 *                 enum: [stable, beta]
 *     responses:
 *       200:
 *         description: The plugins whose channel changed.
 *       400:
 *         description: Not a known channel.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: This desktop is linked to a server, which manages its plugins.
 */
router.post(
  "/channel",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const channel = parsePluginChannel(req.body?.channel);
    if (!channel) {
      res.status(400).json({ error: "channel must be stable or beta" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { setAllPluginChannels } = await import("../../plugins/manage.js");
      const result = await setAllPluginChannels(channel);
      await auditPluginAction(req, "update_plugin_options", "*", {
        channel,
        changed: result.changed,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to change the plugin channel",
        "plugin_options",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/install:
 *   post:
 *     summary: Install a plugin from a registry
 *     description: >
 *       Downloads the release, checks its sha256 and signature against the keys of
 *       the registry it comes from, loads it, grants the capabilities it declares and
 *       starts it along with any installed dependency that is off. Without a
 *       version the newest compatible release is used; naming an older one
 *       pins the plugin there. A bundled plugin at its shipped version needs
 *       no download. capabilities must list exactly what the consent prompt
 *       showed; when it differs from what the release asks for, nothing is
 *       downloaded and the answer is 409 CONSENT_MISMATCH with the real list.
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
 *             required:
 *               - capabilities
 *             properties:
 *               version:
 *                 type: string
 *               channel:
 *                 type: string
 *                 enum: [stable, beta]
 *                 description: The channel to follow. beta installs the newest beta when it is newer than stable.
 *               registryId:
 *                 type: string
 *                 description: The registry to install from, official when unset. It must be turned on, and only the official registry can offer an official plugin id.
 *               capabilities:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: The installed version and the plugin's state.
 *       400:
 *         description: Invalid id, version or capability list, or no capability list.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: Not in that registry.
 *       409:
 *         description: Already installed, incompatible, the consent does not match, the registry is off, the id belongs to an official plugin, or managed by a linked server.
 *       502:
 *         description: The registry could not be reached.
 */
router.post(
  "/:id/install",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const version = readVersion(req.body);
    const capabilities = readCapabilities(req.body);
    const channel =
      req.body?.channel === undefined
        ? "stable"
        : parsePluginChannel(req.body.channel);
    const registryId =
      req.body?.registryId === undefined ? undefined : req.body.registryId;
    if (
      !ID_PATTERN.test(pluginId) ||
      version === null ||
      capabilities === null ||
      channel === null ||
      (registryId !== undefined &&
        (typeof registryId !== "string" || !ID_PATTERN.test(registryId)))
    ) {
      res.status(400).json({
        error: "Invalid plugin id, version, channel, registry or capabilities",
      });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { installPlugin } = await import("../../plugins/manage.js");
      const userId = (req as AuthenticatedRequest).userId as string;
      const result = await installPlugin(pluginId, {
        version,
        channel,
        registryId,
        userId,
        capabilities,
      });
      await auditPluginAction(req, "install_plugin", pluginId, {
        version: result.version,
        registryId: registryId ?? "official",
        capabilities,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to install the plugin",
        "plugin_install",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/update:
 *   post:
 *     summary: Update or change the installed version of a plugin
 *     description: >
 *       Swaps in another release from the registry the plugin came from, newer or older.
 *       If the release declares capabilities the installed one does not, the
 *       request must set acceptCapabilities and list exactly those added
 *       capabilities in capabilities, otherwise it answers 409 with code
 *       CAPABILITIES_ADDED (or CONSENT_MISMATCH) and the list. A running plugin is started
 *       again on the new version. Naming a version that is not the newest
 *       pins the plugin to it.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               version:
 *                 type: string
 *               acceptCapabilities:
 *                 type: boolean
 *               capabilities:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: The new version and the plugin's state.
 *       400:
 *         description: Invalid id or version.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: Not installed, or the version is not in the registry.
 *       409:
 *         description: Same version, new capabilities need consent, or managed by a linked server.
 */
router.post(
  "/:id/update",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const version = readVersion(req.body);
    const capabilities = readCapabilities(req.body);
    if (
      !ID_PATTERN.test(pluginId) ||
      version === null ||
      capabilities === null
    ) {
      res
        .status(400)
        .json({ error: "Invalid plugin id, version or capabilities" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { updatePlugin } = await import("../../plugins/manage.js");
      const userId = (req as AuthenticatedRequest).userId as string;
      const result = await updatePlugin(pluginId, {
        version,
        userId,
        acceptCapabilities: req.body?.acceptCapabilities === true,
        capabilities,
      });
      await auditPluginAction(req, "update_plugin", pluginId, {
        version: result.version,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to update the plugin",
        "plugin_update",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/restore-bundled:
 *   post:
 *     summary: Restore the bundled copy of a plugin
 *     description: >
 *       Drops any update downloaded over a plugin that ships with Termix and
 *       loads the copy from the image again, so a broken release can be rolled
 *       back from the layout repair view. The shipped version is pinned so
 *       auto update does not bring the release back. Dependents restart.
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
 *         description: The restored version and the plugin's state.
 *       400:
 *         description: Invalid plugin id.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       409:
 *         description: The plugin has no bundled copy, or a linked server manages it.
 */
router.post(
  "/:id/restore-bundled",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    if (!ID_PATTERN.test(pluginId)) {
      res.status(400).json({ error: "Invalid plugin id" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { restoreBundledPlugin } = await import("../../plugins/manage.js");
      const result = await restoreBundledPlugin(pluginId);
      await auditPluginAction(req, "restore_bundled_plugin", pluginId, {
        version: result.version,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to restore the bundled copy",
        "plugin_restore_bundled",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}:
 *   delete:
 *     summary: Uninstall a plugin
 *     description: >
 *       Stops the plugin, drops its tables, settings, secrets, grants and
 *       files, and removes it. A plugin that ships with Termix keeps its
 *       files in the image but is marked uninstalled and never loads again
 *       until it is installed from the Plugins tab. Refused while a running
 *       plugin depends on it.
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
 *         description: What was removed.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 *       409:
 *         description: Other running plugins depend on it, it is the default look, or a linked server manages it.
 */
router.delete(
  "/:id",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    if (!ID_PATTERN.test(pluginId)) {
      res.status(400).json({ error: "Invalid plugin id" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const record = await createCurrentPluginRepository().findById(pluginId);
      if (
        record &&
        record.state === "enabled" &&
        declaredCapabilities(record.manifestJson).some((capability) =>
          SIGN_IN_CAPABILITIES.includes(capability),
        ) &&
        (await getHoldSettings()).active
      ) {
        res.status(409).json({
          error:
            "Turn this sign-in plugin off first. That change waits for the other admins.",
          code: "TURN_OFF_FIRST",
        });
        return;
      }
      const { uninstallPlugin } = await import("../../plugins/manage.js");
      const result = await uninstallPlugin(pluginId);
      await auditPluginAction(req, "uninstall_plugin", pluginId, {
        tables: result.removed.tables.length,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to uninstall the plugin",
        "plugin_uninstall",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/options:
 *   patch:
 *     summary: Change a plugin's update choices
 *     description: autoUpdate lets the background check apply new releases that ask for nothing new. pinned holds the plugin at its installed version, which also stops auto-update. channel picks whether betas are offered; going back to stable keeps an installed beta until a stable release passes it.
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
 *             properties:
 *               autoUpdate:
 *                 type: boolean
 *               pinned:
 *                 type: boolean
 *               channel:
 *                 type: string
 *                 enum: [stable, beta]
 *     responses:
 *       200:
 *         description: The saved choices.
 *       400:
 *         description: Invalid request body.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.patch(
  "/:id/options",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    const { autoUpdate, pinned } = req.body ?? {};
    const channel =
      req.body?.channel === undefined
        ? undefined
        : parsePluginChannel(req.body.channel);
    if (
      (autoUpdate !== undefined && typeof autoUpdate !== "boolean") ||
      (pinned !== undefined && typeof pinned !== "boolean") ||
      channel === null
    ) {
      res.status(400).json({
        error:
          "autoUpdate and pinned must be booleans and channel stable or beta",
      });
      return;
    }
    try {
      const { setPluginOptions } = await import("../../plugins/manage.js");
      const result = await setPluginOptions(pluginId, {
        autoUpdate,
        pinned,
        channel,
      });
      await auditPluginAction(req, "update_plugin_options", pluginId, result);
      res.json({ id: pluginId, ...result });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to save plugin options",
        "plugin_options",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/data:
 *   get:
 *     summary: Summarize what a plugin stores
 *     description: The plugin's tables with row counts, key/value count, stored settings per scope, applied migrations, capability grants and the size of its files folder. No values are returned.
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
 *         description: The summary.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.get(
  "/:id/data",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    try {
      const { getPluginDataSummary } = await import("../../plugins/manage.js");
      res.json({ id: pluginId, ...(await getPluginDataSummary(pluginId)) });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read the plugin's data",
        "plugin_data",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/{id}/changelog:
 *   get:
 *     summary: Read an installed plugin's release notes
 *     description: The releases in the plugin's CHANGELOG.md, newest first, each with its date, summary and changes. Empty when the plugin ships no changelog.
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
 *         description: The releases.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 *       404:
 *         description: No such plugin.
 */
router.get(
  "/:id/changelog",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const pluginId = String(req.params.id);
    try {
      const { getPluginChangelog } = await import("../../plugins/manage.js");
      res.json({ id: pluginId, releases: await getPluginChangelog(pluginId) });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read the plugin's release notes",
        "plugin_changelog",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/developer-mode:
 *   get:
 *     summary: Read whether plugin developer mode is on
 *     description: Developer mode lets admins install a .tmxplug from a file, without the registry's signature check. The UI shows a banner while it is on.
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: Whether developer mode is on, and whether TERMIX_REQUIRE_SIGNED_PLUGINS blocks file installs anyway.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 */
router.get(
  "/developer-mode",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    try {
      const { getDeveloperMode } = await import("../../plugins/manage.js");
      const { requireSignedPlugins } = await import("../../plugins/trust.js");
      res.json({
        enabled: await getDeveloperMode(),
        signedOnly: requireSignedPlugins(),
      });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read developer mode",
        "plugin_developer_mode",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/developer-mode:
 *   put:
 *     summary: Turn plugin developer mode on or off
 *     description: Turning it off drops any file that was uploaded but not installed yet. Plugins already installed from a file keep running and stay marked unverified.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - enabled
 *             properties:
 *               enabled:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: The saved value.
 *       400:
 *         description: enabled is not a boolean.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 */
router.put(
  "/developer-mode",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    try {
      const { setDeveloperMode } = await import("../../plugins/manage.js");
      await setDeveloperMode(enabled);
      await auditPluginAction(req, "plugin_developer_mode", "*", { enabled });
      res.json({ enabled });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to save developer mode",
        "plugin_developer_mode",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/community-looks:
 *   get:
 *     summary: Read whether community layouts and themes may run in the page
 *     tags:
 *       - Plugins
 *     responses:
 *       200:
 *         description: Whether the admin allowed it.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 */
router.get(
  "/community-looks",
  authenticateJWT,
  requireManagePlugins,
  async (_req: Request, res: Response) => {
    const { communityLooksAllowed } =
      await import("../../plugins/community-looks.js");
    res.json({ enabled: communityLooksAllowed() });
  },
);

/**
 * @openapi
 * /plugins/community-looks:
 *   put:
 *     summary: Let community layouts and themes run in the page
 *     description: A layout draws the whole app, so in the page it can read and do anything the signed in user can. Only for plugins you trust. Takes effect when the page reloads.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - enabled
 *             properties:
 *               enabled:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: The saved value.
 *       400:
 *         description: enabled is not a boolean.
 *       403:
 *         description: The caller lacks admin.plugins.manage.
 */
router.put(
  "/community-looks",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const enabled = req.body?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    try {
      const { setCommunityLooks } =
        await import("../../plugins/community-looks.js");
      await setCommunityLooks(enabled);
      await auditPluginAction(req, "plugin_community_looks", "*", { enabled });
      res.json({ enabled });
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to save the community looks setting",
        "plugin_community_looks",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/upload:
 *   post:
 *     summary: Upload a .tmxplug to install from a file
 *     description: >
 *       Developer mode only. The body is the raw .tmxplug (at most 50 MB).
       The release's .sig may come base64 encoded in the
       X-Termix-Plugin-Signature header; an official one makes the file
       install as an official plugin, and it may then fill in a plugin
       whose download failed.
 *       The file is checked (archive, manifest, plugin API) and held for 30
 *       minutes, but nothing is loaded. The answer lists what it asks for so
 *       the admin can agree, then POST /plugins/upload/{token}/install
 *       installs it. A file can replace an earlier upload with the same id,
 *       never a bundled or registry plugin.
 *     tags:
 *       - Plugins
 *     requestBody:
 *       required: true
 *       content:
 *         application/octet-stream:
 *           schema:
 *             type: string
 *             format: binary
 *     responses:
 *       200:
 *         description: A token plus the plugin's id, name, version and capabilities.
 *       400:
 *         description: Not a valid .tmxplug or manifest.
 *       403:
 *         description: Developer mode is off, signed plugins are required, or the caller lacks admin.plugins.manage.
 *       409:
 *         description: The id belongs to a bundled or registry plugin, the plugin API does not match, or managed by a linked server.
 *       413:
 *         description: The file is larger than 50 MB.
 */
router.post(
  "/upload",
  authenticateJWT,
  requireManagePlugins,
  express.raw({
    type: "application/octet-stream",
    limit: MAX_UPLOAD_BYTES,
  }),
  async (req: Request, res: Response) => {
    if (await refuseOnLinkedDesktop(res)) return;
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({
        error: "Send the .tmxplug as application/octet-stream",
        code: "INVALID_ARTIFACT",
      });
      return;
    }
    try {
      const { stageUpload } = await import("../../plugins/manage.js");
      // The release's .sig, base64 encoded, so an official file installs as
      // official (and may write the tables its 2.8 version left).
      const header = req.get("x-termix-plugin-signature");
      const signature = header
        ? Buffer.from(header, "base64").toString("utf8")
        : null;
      res.json(await stageUpload(req.body, signature));
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to read the uploaded plugin",
        "plugin_upload",
      );
    }
  },
);

/**
 * @openapi
 * /plugins/upload/{token}/install:
 *   post:
 *     summary: Install a plugin uploaded from a file
 *     description: >
 *       Developer mode only. capabilities must list exactly what the upload
 *       asks for, as the consent prompt showed it. The plugin is installed,
 *       granted those capabilities and started, and is marked unverified for
 *       as long as it stays installed.
 *     tags:
 *       - Plugins
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - capabilities
 *             properties:
 *               capabilities:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: The installed version and the plugin's state.
 *       400:
 *         description: Invalid token or capability list.
 *       403:
 *         description: Developer mode is off, signed plugins are required, or the caller lacks admin.plugins.manage.
 *       404:
 *         description: The upload expired or never existed.
 *       409:
 *         description: The consent does not match, the id is taken, or managed by a linked server.
 */
router.post(
  "/upload/:token/install",
  authenticateJWT,
  requireManagePlugins,
  async (req: Request, res: Response) => {
    const token = String(req.params.token);
    const capabilities = readCapabilities(req.body);
    if (!/^[a-f0-9]{32}$/.test(token) || capabilities === null) {
      res.status(400).json({ error: "Invalid upload token or capabilities" });
      return;
    }
    if (await refuseOnLinkedDesktop(res)) return;
    try {
      const { installUpload } = await import("../../plugins/manage.js");
      const userId = (req as AuthenticatedRequest).userId as string;
      const result = await installUpload(token, { userId, capabilities });
      await auditPluginAction(req, "install_plugin_from_file", result.id, {
        version: result.version,
        capabilities,
        verified: false,
      });
      res.json(result);
    } catch (error) {
      sendManageError(
        res,
        error,
        "Failed to install the plugin",
        "plugin_install",
      );
    }
  },
);

export default router;
