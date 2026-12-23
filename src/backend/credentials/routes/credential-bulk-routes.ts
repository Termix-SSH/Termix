import { reorderHandler } from "../../http/reorder.js";
import type { RequestHandler, Router } from "express";
import { authLogger } from "../../logging/logger.js";
import { createCurrentCredentialRepository } from "../../database/repositories/factory.js";

export function registerCredentialBulkRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
  requireEditPermission: RequestHandler,
  requireDataAccess: RequestHandler,
): void {
  /**
   * @openapi
   * /credentials/reorder:
   *   put:
   *     summary: Reorder credentials
   *     description: Sets a manual sortOrder for multiple credentials within the same folder, used by drag-to-reorder in the sidebar's manual sort mode.
   *     tags:
   *       - Credentials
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
   *         description: Credentials reordered successfully.
   *       400:
   *         description: Invalid positions array.
   *       500:
   *         description: Failed to reorder credentials.
   */
  router.put(
    "/reorder",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    reorderHandler("credentials", authLogger, (userId, positions) =>
      createCurrentCredentialRepository().reorderForUser(userId, positions),
    ),
  );
}
