import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../audit/audit-logger.js";
import type { TrashKind } from "../database/repositories/trash-repository.js";
import { manualCreateBlockedBy, requireManualCreate } from "../hosts/locks.js";
import { databaseLogger } from "../logging/logger.js";
import { TrashRestoreError } from "./restore.js";
import {
  listTrash,
  purgeTrash,
  restoreFromTrash,
  trashDays,
  type DeleteMode,
} from "./trash.js";

/** `?forGood=true` on a delete skips the trash. */
export function readDeleteMode(req: Request): DeleteMode {
  return req.query.forGood === "true" ? "forGood" : "trash";
}

const userOf = (req: Request) => (req as AuthenticatedRequest).userId;

async function audit(
  req: Request,
  action: string,
  kind: TrashKind,
  name: string,
  details: Record<string, unknown>,
  recordId?: number | null,
): Promise<void> {
  const userId = userOf(req);
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: `${action}_${kind}`,
    resourceType: kind,
    resourceId: recordId ? String(recordId) : undefined,
    resourceName: name,
    details: JSON.stringify(details),
    ipAddress,
    userAgent,
    success: true,
  });
}

function failed(res: Response, message: string, error: unknown) {
  databaseLogger.error(message, error, { operation: "trash" });
  res.status(500).json({ error: message });
}

interface TrashRouteDeps {
  kinds: TrashKind[];
  authenticateJWT: RequestHandler;
  requireDataAccess: RequestHandler;
  requireView: RequestHandler;
  requireCreate: RequestHandler;
  requireDelete: RequestHandler;
}

/** The same routes for hosts with their folders, and for credentials. */
export function registerTrashRoutes(router: Router, deps: TrashRouteDeps) {
  const { kinds, authenticateJWT, requireDataAccess } = deps;

  /**
   * @openapi
   * /host/trash:
   *   get:
   *     summary: List deleted hosts and folders
   *     description: What the caller deleted and can still restore. Never carries a secret.
   *     tags:
   *       - SSH
   *     responses:
   *       200:
   *         description: How many days things are kept, and the items.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 days:
   *                   type: integer
   *                 items:
   *                   type: array
   *                   items:
   *                     type: object
   *                     properties:
   *                       id:
   *                         type: integer
   *                       kind:
   *                         type: string
   *                         enum: [host, folder, credential]
   *                       name:
   *                         type: string
   *                       detail:
   *                         type: string
   *                       folder:
   *                         type: string
   *                       hosts:
   *                         type: integer
   *                       deletedBy:
   *                         type: string
   *                       deletedAt:
   *                         type: string
   *                       expiresAt:
   *                         type: string
   * /credentials/trash:
   *   get:
   *     summary: List deleted credentials
   *     description: What the caller deleted and can still restore. Never carries a secret.
   *     tags:
   *       - Credentials
   *     responses:
   *       200:
   *         description: How many days things are kept, and the items, as for /host/trash.
   */
  router.get(
    "/trash",
    authenticateJWT,
    deps.requireView,
    async (req: Request, res: Response) => {
      try {
        res.json({
          days: trashDays(),
          items: await listTrash(userOf(req), kinds),
        });
      } catch (error) {
        failed(res, "Failed to read the trash", error);
      }
    },
  );

  /**
   * @openapi
   * /host/trash/{id}/restore:
   *   post:
   *     summary: Restore a deleted host or folder
   *     description: Puts it back with its id, logins, shares and settings. notes names what could not come back.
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
   *         description: What was restored.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 kind:
   *                   type: string
   *                 name:
   *                   type: string
   *                 recordId:
   *                   type: integer
   *                 hosts:
   *                   type: array
   *                   items:
   *                     type: integer
   *                 notes:
   *                   type: array
   *                   items:
   *                     type: string
   *                     enum: [parent, credential, jump, shares, parts, folder, secrets]
   *       404:
   *         description: Not in the caller's trash.
   *       409:
   *         description: Something else uses its id now.
   * /credentials/trash/{id}/restore:
   *   post:
   *     summary: Restore a deleted credential
   *     description: Puts it back with its id and shares, and gives the hosts that used it their login back.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: What was restored, as for /host/trash/{id}/restore.
   *       404:
   *         description: Not in the caller's trash.
   *       409:
   *         description: Something else uses its id now.
   */
  router.post(
    "/trash/:id/restore",
    authenticateJWT,
    deps.requireCreate,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "Invalid id" });
      }
      if (kinds.includes("host") && manualCreateBlockedBy()) {
        return requireManualCreate(req, res, () => undefined);
      }
      try {
        const result = await restoreFromTrash(userOf(req), id, kinds);
        if (!result) return res.status(404).json({ error: "Not in the trash" });
        await audit(
          req,
          "restore",
          result.kind,
          result.name,
          { hosts: result.hosts.length, notes: result.notes },
          result.recordId,
        );
        res.json(result);
      } catch (error) {
        if (error instanceof TrashRestoreError && error.code === "id_taken") {
          return res.status(409).json({ error: error.message });
        }
        failed(res, "Failed to restore", error);
      }
    },
  );

  /**
   * @openapi
   * /host/trash:
   *   delete:
   *     summary: Delete hosts and folders in the trash for good
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: query
   *         name: ids
   *         description: Item ids, separated by commas. Leave it out to empty the trash.
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: How many items were deleted.
   *       400:
   *         description: Invalid ids.
   * /credentials/trash:
   *   delete:
   *     summary: Delete credentials in the trash for good
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: query
   *         name: ids
   *         description: Item ids, separated by commas. Leave it out to empty the trash.
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: How many items were deleted.
   *       400:
   *         description: Invalid ids.
   */
  router.delete(
    "/trash",
    authenticateJWT,
    deps.requireDelete,
    async (req: Request, res: Response) => {
      let ids: number[] | undefined;
      if (req.query.ids !== undefined) {
        const parts =
          typeof req.query.ids === "string" ? req.query.ids.split(",") : [];
        ids = parts.map(Number);
        if (
          ids.length === 0 ||
          !ids.every((id) => Number.isInteger(id) && id > 0)
        ) {
          return res.status(400).json({ error: "Invalid ids" });
        }
      }
      try {
        const gone = await purgeTrash(userOf(req), kinds, ids);
        for (const item of gone) {
          await audit(
            req,
            "purge",
            item.kind as TrashKind,
            item.name,
            { deletedAt: item.deletedAt },
            item.recordId,
          );
        }
        res.json({ deleted: gone.length });
      } catch (error) {
        failed(res, "Failed to delete from the trash", error);
      }
    },
  );
}
