import type { Request, RequestHandler, Response, Router } from "express";
import {
  readWorkspaceName,
  readWorkspacePayload,
  WORKSPACES_PER_USER,
} from "../../../types/saved-workspaces/payload.js";
import { reorderHandler } from "../../http/reorder.js";
import { actor, logError } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import type { WorkspaceRepository } from "./repository.js";

const NOT_FOUND = { error: "Workspace not found" };
const BAD_NAME = { error: "A name of 1 to 80 characters is required" };
const BAD_PAYLOAD = { error: "The workspace can't be read or is too big" };

export function registerRoutes(
  router: Router,
  ctx: FeatureContext,
  repo: WorkspaceRepository,
): void {
  router.use(ctx.rbac.require("use"));

  const route =
    (
      what: string,
      run: (req: Request, res: Response, userId: string) => Promise<unknown>,
    ): RequestHandler =>
    async (req, res) => {
      try {
        await run(req, res, actor(ctx));
      } catch (error) {
        logError(ctx, `Failed to ${what}`, error, "saved_workspaces");
        res.status(500).json({ error: `Failed to ${what}` });
      }
    };

  /**
   * @openapi
   * /plugin-api/saved-workspaces:
   *   get:
   *     summary: List your saved workspaces
   *     description: In your order, without the tabs in them.
   *     tags:
   *       - Saved Workspaces
   *     responses:
   *       200:
   *         description: The workspaces, each with id, name and tabCount.
   */
  router.get(
    "/",
    route("list the workspaces", async (_req, res, userId) =>
      res.json(await repo.list(userId)),
    ),
  );

  /**
   * @openapi
   * /plugin-api/saved-workspaces:
   *   post:
   *     summary: Save a workspace
   *     tags:
   *       - Saved Workspaces
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, payload]
   *             properties:
   *               name:
   *                 type: string
   *                 maxLength: 80
   *               payload:
   *                 type: object
   *                 description: The tabs, splits and order. Secrets are left out.
   *     responses:
   *       201:
   *         description: The saved workspace, without its tabs.
   *       400:
   *         description: The name or the payload can't be used.
   *       409:
   *         description: You have the most workspaces one person can save.
   */
  router.post(
    "/",
    route("save the workspace", async (req, res, userId) => {
      const name = readWorkspaceName(req.body?.name);
      if (!name) return res.status(400).json(BAD_NAME);
      const payload = readWorkspacePayload(req.body?.payload);
      if (!payload) return res.status(400).json(BAD_PAYLOAD);
      const created = await repo.create(
        userId,
        { name, payload },
        WORKSPACES_PER_USER,
      );
      if (!created) {
        return res.status(409).json({
          error: `You can save up to ${WORKSPACES_PER_USER} workspaces`,
          code: "TOO_MANY_WORKSPACES",
        });
      }
      return res.status(201).json(created);
    }),
  );

  /**
   * @openapi
   * /plugin-api/saved-workspaces/order:
   *   put:
   *     summary: Reorder your saved workspaces
   *     tags:
   *       - Saved Workspaces
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               positions:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     id:
   *                       type: integer
   *                     sortOrder:
   *                       type: integer
   *     responses:
   *       200:
   *         description: How many moved.
   *       400:
   *         description: Invalid request.
   */
  router.put(
    "/order",
    reorderHandler("saved workspaces", ctx.log, (_userId, positions) =>
      repo.reorder(actor(ctx), positions),
    ),
  );

  /**
   * @openapi
   * /plugin-api/saved-workspaces/{id}:
   *   get:
   *     summary: Get a saved workspace with its tabs
   *     tags:
   *       - Saved Workspaces
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The workspace and its payload.
   *       404:
   *         description: You have no workspace with this id.
   */
  router.get(
    "/:id",
    route("read the workspace", async (req, res, userId) => {
      const found = await repo.get(userId, Number(req.params.id));
      return found ? res.json(found) : res.status(404).json(NOT_FOUND);
    }),
  );

  /**
   * @openapi
   * /plugin-api/saved-workspaces/{id}:
   *   put:
   *     summary: Rename a saved workspace or replace its tabs
   *     tags:
   *       - Saved Workspaces
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *                 maxLength: 80
   *               payload:
   *                 type: object
   *     responses:
   *       200:
   *         description: The changed workspace, without its tabs.
   *       400:
   *         description: The name or the payload can't be used.
   *       404:
   *         description: You have no workspace with this id.
   */
  router.put(
    "/:id",
    route("change the workspace", async (req, res, userId) => {
      const body = (req.body ?? {}) as { name?: unknown; payload?: unknown };
      const name =
        body.name === undefined ? undefined : readWorkspaceName(body.name);
      if (name === null) return res.status(400).json(BAD_NAME);
      const payload =
        body.payload === undefined
          ? undefined
          : readWorkspacePayload(body.payload);
      if (payload === null) return res.status(400).json(BAD_PAYLOAD);
      const updated = await repo.update(userId, Number(req.params.id), {
        name,
        payload,
      });
      return updated ? res.json(updated) : res.status(404).json(NOT_FOUND);
    }),
  );

  /**
   * @openapi
   * /plugin-api/saved-workspaces/{id}:
   *   delete:
   *     summary: Delete a saved workspace
   *     tags:
   *       - Saved Workspaces
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Deleted.
   *       404:
   *         description: You have no workspace with this id.
   */
  router.delete(
    "/:id",
    route("delete the workspace", async (req, res, userId) =>
      (await repo.remove(userId, Number(req.params.id)))
        ? res.json({ success: true })
        : res.status(404).json(NOT_FOUND),
    ),
  );
}
