/**
 * Remote sites, for the admins who manage them. The API key is only ever
 * sent to the remote; it is never returned by these routes.
 */

import express, {
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import type { PluginSyncHost } from "../../plugins/sdk/backend.js";
import type { FeatureContext } from "../types.js";
import { SiteError, normalizeBaseUrl, type Sites } from "./sites.js";

function fail(res: Response, error: unknown, fallback: string) {
  if (error instanceof SiteError) {
    return res.status(error.status).json({ error: error.message });
  }
  return res.status(500).json({ error: fallback });
}

const idOf = (req: Request) => {
  const id = Number(req.params.id);
  return Number.isSafeInteger(id) ? id : -1;
};

const roleIds = (value: unknown): number[] | undefined =>
  Array.isArray(value)
    ? value.filter((id): id is number => Number.isSafeInteger(id))
    : undefined;

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export function createSitesRouter(
  ctx: FeatureContext,
  host: PluginSyncHost,
  sites: Sites,
  log: { error: (message: string, meta?: unknown) => void },
  router: express.Router = express.Router(),
): express.Router {
  router.use("/sites", ctx.rbac.require("sites") as unknown as RequestHandler);
  router.use(
    "/overview",
    ctx.rbac.require("sites") as unknown as RequestHandler,
  );
  router.use("/roles", ctx.rbac.require("sites") as unknown as RequestHandler);

  /**
   * @openapi
   * /plugin-api/sync/overview:
   *   get:
   *     summary: Health of all remote sites
   *     description: Counts of sites, how many answer, and how many of their hosts are online, from the last refresh.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The roll up.
   */
  router.get("/overview", async (_req: Request, res: Response) => {
    try {
      res.json(await sites.overview());
    } catch (error) {
      log.error("Could not read the overview", error);
      res.status(500).json({ error: "Failed to read the overview" });
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/sites:
   *   get:
   *     summary: Remote sites
   *     description: The Termix servers this server manages, with how the last refresh went. API keys are never returned.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The sites.
   */
  router.get("/sites", async (_req: Request, res: Response) => {
    try {
      res.json({ sites: await sites.list() });
    } catch (error) {
      fail(res, error, "Failed to list sites");
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/sites:
   *   post:
   *     summary: Add a remote site
   *     description: Saves the site with an API key made on it, then mirrors its SSH hosts as read only hosts owned by the user who adds it, in a folder named after the site. The key's user on the remote decides which hosts exist here. shareRoles lists the roles the hosts are shared with.
   *     tags:
   *       - Sync
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               baseUrl:
   *                 type: string
   *               apiKey:
   *                 type: string
   *               shareRoles:
   *                 type: array
   *                 items:
   *                   type: integer
   *     responses:
   *       200:
   *         description: The site, with the result of the first refresh.
   *       400:
   *         description: Missing or invalid fields.
   *       409:
   *         description: That site is already added.
   */
  router.post("/sites", async (req: Request, res: Response) => {
    const baseUrl = await normalizeBaseUrl(host, req.body?.baseUrl);
    const apiKey = text(req.body?.apiKey, 500);
    const name = text(req.body?.name, 100);
    if (!baseUrl || !apiKey || !name) {
      return res
        .status(400)
        .json({ error: "Name, address and API key are required" });
    }
    try {
      res.json({
        site: await sites.create({
          name,
          baseUrl,
          apiKey,
          ownerId: (req as Request & { userId: string }).userId,
          shareRoles: roleIds(req.body?.shareRoles) ?? [],
        }),
      });
    } catch (error) {
      fail(res, error, "Failed to add the site");
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/sites/{id}:
   *   put:
   *     summary: Rename a site, replace its API key or change who sees its hosts
   *     description: A new API key is tried straight away. A new name moves the hosts to a folder with that name.
   *     tags:
   *       - Sync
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
   *               apiKey:
   *                 type: string
   *                 description: Leave out to keep the saved one
   *               shareRoles:
   *                 type: array
   *                 items:
   *                   type: integer
   *     responses:
   *       200:
   *         description: The site.
   *       404:
   *         description: No such site.
   */
  router.put("/sites/:id", async (req: Request, res: Response) => {
    try {
      res.json({
        site: await sites.update(idOf(req), {
          name: text(req.body?.name, 100) || undefined,
          apiKey: text(req.body?.apiKey, 500) || undefined,
          shareRoles: roleIds(req.body?.shareRoles),
        }),
      });
    } catch (error) {
      fail(res, error, "Failed to update the site");
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/sites/{id}:
   *   delete:
   *     summary: Remove a remote site
   *     description: Forgets the site and its cached hosts. The API key stays valid on the remote until it is deleted there.
   *     tags:
   *       - Sync
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Removed.
   */
  router.delete("/sites/:id", async (req: Request, res: Response) => {
    try {
      await sites.remove(idOf(req));
      res.json({ success: true });
    } catch (error) {
      fail(res, error, "Failed to remove the site");
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/sites/{id}/refresh:
   *   post:
   *     summary: Read a site's hosts and status again
   *     description: Hosts and status are also refreshed every minute.
   *     tags:
   *       - Sync
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The site after the refresh.
   *       404:
   *         description: No such site.
   */
  router.post("/sites/:id/refresh", async (req: Request, res: Response) => {
    try {
      res.json({ site: await sites.refresh(idOf(req)) });
    } catch (error) {
      fail(res, error, "Failed to refresh the site");
    }
  });

  /**
   * @openapi
   * /plugin-api/sync/roles:
   *   get:
   *     summary: Roles the mirrored hosts can be shared with
   *     description: For the picker when adding or editing a site.
   *     tags:
   *       - Sync
   *     responses:
   *       200:
   *         description: The roles.
   */
  router.get("/roles", async (_req: Request, res: Response) => {
    try {
      res.json({ roles: await ctx.hosts.listRoles() });
    } catch (error) {
      fail(res, error, "Failed to list roles");
    }
  });

  return router;
}
