import type { Request, RequestHandler, Response, Router } from "express";
import {
  createCurrentHostUsageRepository,
  createCurrentSmartFolderRepository,
} from "../../database/repositories/factory.js";
import { databaseLogger } from "../../logging/logger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import {
  checkSmartRules,
  MAX_SMART_FOLDER_NAME,
  MAX_SMART_FOLDERS,
  parseSmartRules,
} from "../../../types/smart-folders.js";
import type { AuthenticatedRequest } from "../../../types/index.js";

const MAX_OS_NAME = 120;

type Stored = Awaited<
  ReturnType<
    ReturnType<typeof createCurrentSmartFolderRepository>["listByUserId"]
  >
>[number];

function answer(row: Stored) {
  return {
    id: row.id,
    syncId: row.syncId,
    name: row.name,
    rules: parseSmartRules(row.rules),
  };
}

function readFolder(body: unknown): { name: string; rules: string } | null {
  const { name, rules } = (body ?? {}) as { name?: unknown; rules?: unknown };
  const title = typeof name === "string" ? name.trim() : "";
  const checked = checkSmartRules(rules);
  if (!title || title.length > MAX_SMART_FOLDER_NAME || !checked) return null;
  return { name: title, rules: JSON.stringify(checked) };
}

const userOf = (req: Request) => (req as AuthenticatedRequest).userId;

function failed(res: Response, message: string, error: unknown) {
  databaseLogger.error(message, error);
  res.status(500).json({ error: message });
}

export function registerSmartFolderRoutes(
  router: Router,
  authenticate: RequestHandler,
  requireView: RequestHandler,
): void {
  /**
   * @openapi
   * /host/smart-folders:
   *   get:
   *     summary: List the caller's smart folders
   *     description: A smart folder is a saved host filter. The app matches the rules against the hosts it lists.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: The folders.
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 type: object
   *                 properties:
   *                   id:
   *                     type: integer
   *                   syncId:
   *                     type: string
   *                   name:
   *                     type: string
   *                   rules:
   *                     type: object
   *       500:
   *         description: Failed to read the folders.
   */
  router.get(
    "/smart-folders",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      try {
        const rows = await createCurrentSmartFolderRepository().listByUserId(
          userOf(req),
        );
        res.json(rows.map(answer));
      } catch (error) {
        failed(res, "Failed to read smart folders", error);
      }
    },
  );

  /**
   * @openapi
   * /host/smart-folders:
   *   post:
   *     summary: Save a smart folder
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, rules]
   *             properties:
   *               name:
   *                 type: string
   *                 maxLength: 64
   *               rules:
   *                 type: object
   *                 description: '{"match": "all" or "any", "rules": [...]}. A rule is {field, values} for tag, os, status, protocol, auth, feature and text, {field: "customField", name, values}, or {field: "lastUsed", days, older}.'
   *     responses:
   *       200:
   *         description: The saved folder.
   *       400:
   *         description: Invalid name or rules.
   *       409:
   *         description: The caller already has the most folders allowed.
   *       500:
   *         description: Failed to save the folder.
   */
  router.post(
    "/smart-folders",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      const folder = readFolder(req.body);
      if (!folder) {
        return res.status(400).json({ error: "Invalid name or rules" });
      }
      try {
        const repository = createCurrentSmartFolderRepository();
        const existing = await repository.listByUserId(userOf(req));
        if (existing.length >= MAX_SMART_FOLDERS) {
          return res.status(409).json({ error: "Too many smart folders" });
        }
        res.json(answer(await repository.create(userOf(req), folder)));
      } catch (error) {
        failed(res, "Failed to save the smart folder", error);
      }
    },
  );

  /**
   * @openapi
   * /host/smart-folders/{id}:
   *   put:
   *     summary: Change a smart folder
   *     tags:
   *       - SSH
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
   *             required: [name, rules]
   *             properties:
   *               name:
   *                 type: string
   *               rules:
   *                 type: object
   *     responses:
   *       200:
   *         description: The saved folder.
   *       400:
   *         description: Invalid name or rules.
   *       404:
   *         description: The caller has no folder with that id.
   *       500:
   *         description: Failed to save the folder.
   */
  router.put(
    "/smart-folders/:id",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      const id = Number(req.params.id);
      const folder = readFolder(req.body);
      if (!Number.isInteger(id) || id <= 0 || !folder) {
        return res.status(400).json({ error: "Invalid name or rules" });
      }
      try {
        const row = await createCurrentSmartFolderRepository().update(
          userOf(req),
          id,
          folder,
        );
        if (!row) return res.status(404).json({ error: "Folder not found" });
        res.json(answer(row));
      } catch (error) {
        failed(res, "Failed to save the smart folder", error);
      }
    },
  );

  /**
   * @openapi
   * /host/smart-folders/{id}:
   *   delete:
   *     summary: Delete a smart folder
   *     description: The hosts it shows are not touched.
   *     tags:
   *       - SSH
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
   *         description: The caller has no folder with that id.
   *       500:
   *         description: Failed to delete the folder.
   */
  router.delete(
    "/smart-folders/:id",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      const id = Number(req.params.id);
      try {
        const deleted =
          Number.isInteger(id) &&
          (await createCurrentSmartFolderRepository().delete(userOf(req), id));
        if (!deleted) {
          return res.status(404).json({ error: "Folder not found" });
        }
        res.json({ success: true });
      } catch (error) {
        failed(res, "Failed to delete the smart folder", error);
      }
    },
  );

  /**
   * @openapi
   * /host/usage:
   *   get:
   *     summary: When the caller last opened each host, and the OS it reported
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: One entry per host with something recorded.
   *         content:
   *           application/json:
   *             schema:
   *               type: array
   *               items:
   *                 type: object
   *                 properties:
   *                   hostId:
   *                     type: integer
   *                   lastUsedAt:
   *                     type: string
   *                     nullable: true
   *                   os:
   *                     type: string
   *                     nullable: true
   *       500:
   *         description: Failed to read.
   */
  router.get(
    "/usage",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      try {
        res.json(
          await createCurrentHostUsageRepository().listByUserId(userOf(req)),
        );
      } catch (error) {
        failed(res, "Failed to read host usage", error);
      }
    },
  );

  /**
   * @openapi
   * /host/usage/{hostId}:
   *   put:
   *     summary: Record that the caller opened a host, or the OS it reported
   *     description: Smart folders match on both. Kept per user.
   *     tags:
   *       - SSH
   *     parameters:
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
   *             properties:
   *               used:
   *                 type: boolean
   *               os:
   *                 type: string
   *                 maxLength: 120
   *     responses:
   *       200:
   *         description: Recorded.
   *       400:
   *         description: Nothing to record.
   *       403:
   *         description: The caller cannot reach the host.
   *       500:
   *         description: Failed to record.
   */
  router.put(
    "/usage/:hostId",
    authenticate,
    requireView,
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.hostId);
      const { used, os } = (req.body ?? {}) as {
        used?: unknown;
        os?: unknown;
      };
      const name =
        typeof os === "string" ? os.trim().slice(0, MAX_OS_NAME) : "";
      if (
        !Number.isInteger(hostId) ||
        hostId <= 0 ||
        (used !== true && !name)
      ) {
        return res.status(400).json({ error: "Nothing to record" });
      }
      try {
        const access = await PermissionManager.getInstance().canAccessHost(
          userOf(req),
          hostId,
          "connect",
        );
        if (!access.hasAccess) {
          return res.status(403).json({ error: "Access denied" });
        }
        await createCurrentHostUsageRepository().record(userOf(req), hostId, {
          ...(used === true ? { lastUsedAt: new Date().toISOString() } : {}),
          ...(name ? { os: name } : {}),
        });
        res.json({ success: true });
      } catch (error) {
        failed(res, "Failed to record host usage", error);
      }
    },
  );
}
