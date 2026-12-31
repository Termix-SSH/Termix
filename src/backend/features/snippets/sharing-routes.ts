import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import { paramId, shareExpiry } from "./route-helpers.js";
import { actor, logError } from "../shared/requests.js";
import { isNonEmptyString } from "../../utils/values.js";
import { syncedRowsChanged } from "../../sync/changed.js";

export function registerSharingRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
): void {
  // Sharing (moved from core's /rbac/snippet* routes)

  /**
   * @openapi
   * /plugin-api/snippets/share-targets/users:
   *   get:
   *     summary: Users the caller may share snippets with
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: Users list.
   *       500:
   *         description: Failed to list users.
   */
  router.get(
    "/share-targets/users",
    ctx.rbac.require("share") as never,
    async (_req: Request, res: Response) => {
      try {
        res.json({ users: await ctx.hosts.listUsers() });
      } catch (err) {
        logError(
          ctx,
          "Failed to list share target users",
          err,
          "snippet_share_targets_users_failed",
        );
        res.status(500).json({ error: "Failed to list users" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/share-targets/roles:
   *   get:
   *     summary: Non-system roles the caller may share snippets with
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: Roles list.
   *       500:
   *         description: Failed to list roles.
   */
  router.get(
    "/share-targets/roles",
    ctx.rbac.require("share") as never,
    async (_req: Request, res: Response) => {
      try {
        res.json({ roles: await ctx.hosts.listRoles() });
      } catch (err) {
        logError(
          ctx,
          "Failed to list share target roles",
          err,
          "snippet_share_targets_roles_failed",
        );
        res.status(500).json({ error: "Failed to list roles" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}/share:
   *   post:
   *     summary: Share a snippet with a user or role
   *     tags:
   *       - Snippets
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
   *               targetType:
   *                 type: string
   *                 enum: [user, role]
   *               targetUserId:
   *                 type: string
   *               targetRoleId:
   *                 type: integer
   *               expiresAt:
   *                 type: string
   *     responses:
   *       200:
   *         description: Snippet access updated.
   *       400:
   *         description: Invalid request.
   *       403:
   *         description: Not the snippet's owner.
   */
  router.post(
    "/:id/share",
    ctx.rbac.require("share") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const id = String(req.params.id);
      const snippetId = parseInt(id, 10);
      if (isNaN(snippetId))
        return res.status(400).json({ error: "Invalid snippet ID" });

      const { targetType, targetUserId, targetRoleId, expiresAt } =
        req.body ?? {};
      if (targetType !== "user" && targetType !== "role") {
        return res
          .status(400)
          .json({ error: "targetType must be user or role" });
      }
      if (targetType === "user" && !isNonEmptyString(targetUserId)) {
        return res.status(400).json({ error: "targetUserId is required" });
      }
      if (targetType === "role" && typeof targetRoleId !== "number") {
        return res.status(400).json({ error: "targetRoleId is required" });
      }
      const expiry = shareExpiry(expiresAt);
      if (expiry === undefined) {
        return res.status(400).json({ error: "expiresAt must be a date" });
      }

      try {
        const snippet = await repo.findOwnedById(userId, snippetId);
        if (!snippet)
          return res.status(403).json({ error: "Not snippet owner" });

        await repo.upsertSnippetAccess({
          snippetId,
          grantedBy: userId,
          expiresAt: expiry,
          ...(targetType === "user"
            ? { targetType: "user" as const, targetUserId }
            : { targetType: "role" as const, targetRoleId }),
        });
        syncedRowsChanged();

        res.json({
          success: true,
          message: `Snippet shared successfully with ${targetType}`,
        });
      } catch (err) {
        logError(ctx, "Failed to share snippet", err, "snippet_share_failed");
        res.status(500).json({ error: "Failed to share snippet" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/folder/share:
   *   put:
   *     summary: Share every owned snippet in a folder
   *     description: Also shares snippets in subfolders ("Parent / Child").
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               folder:
   *                 type: string
   *               targetType:
   *                 type: string
   *                 enum: [user, role]
   *               targetUserId:
   *                 type: string
   *               targetRoleId:
   *                 type: integer
   *               expiresAt:
   *                 type: string
   *     responses:
   *       200:
   *         description: Snippet folder shared.
   *       400:
   *         description: Invalid request.
   */
  router.put(
    "/folder/share",
    ctx.rbac.require("share") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const { folder, targetType, targetUserId, targetRoleId, expiresAt } =
        req.body ?? {};

      if (!isNonEmptyString(folder)) {
        return res.status(400).json({ error: "folder is required" });
      }
      if (targetType !== "user" && targetType !== "role") {
        return res
          .status(400)
          .json({ error: "targetType must be user or role" });
      }
      if (targetType === "user" && !isNonEmptyString(targetUserId)) {
        return res.status(400).json({ error: "targetUserId is required" });
      }
      if (targetType === "role" && typeof targetRoleId !== "number") {
        return res.status(400).json({ error: "targetRoleId is required" });
      }
      const expiry = shareExpiry(expiresAt);
      if (expiry === undefined) {
        return res.status(400).json({ error: "expiresAt must be a date" });
      }

      try {
        const snippetsInFolder = await repo.listOwnedSnippetsInFolder(
          userId,
          folder,
        );
        for (const snippet of snippetsInFolder) {
          await repo.upsertSnippetAccess({
            snippetId: snippet.id,
            grantedBy: userId,
            expiresAt: expiry,
            ...(targetType === "user"
              ? { targetType: "user" as const, targetUserId }
              : { targetType: "role" as const, targetRoleId }),
          });
        }
        syncedRowsChanged();

        res.json({ success: true, snippetsShared: snippetsInFolder.length });
      } catch (err) {
        logError(
          ctx,
          "Failed to share snippet folder",
          err,
          "snippet_folder_share_failed",
        );
        res.status(500).json({ error: "Failed to share snippet folder" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}/access/{accessId}:
   *   delete:
   *     summary: Revoke a snippet share
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: accessId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Snippet access revoked.
   *       400:
   *         description: Invalid request.
   *       403:
   *         description: Not the snippet's owner.
   */
  router.delete(
    "/:id/access/:accessId",
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const snippetId = paramId(req.params.id);
      const accessId = paramId(req.params.accessId);
      if (isNaN(snippetId) || isNaN(accessId)) {
        return res.status(400).json({ error: "Invalid request" });
      }

      try {
        const snippet = await repo.findOwnedById(userId, snippetId);
        if (!snippet)
          return res.status(403).json({ error: "Not snippet owner" });

        await repo.revokeSnippetAccess(accessId, snippetId);
        syncedRowsChanged();
        res.json({ success: true, message: "Snippet access revoked" });
      } catch (err) {
        logError(
          ctx,
          "Failed to revoke snippet access",
          err,
          "snippet_access_revoke_failed",
        );
        res.status(500).json({ error: "Failed to revoke snippet access" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}/access:
   *   get:
   *     summary: List who a snippet is shared with
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: List of access grants.
   *       400:
   *         description: Invalid snippet ID.
   *       403:
   *         description: Not the snippet's owner.
   */
  router.get("/:id/access", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const snippetId = paramId(req.params.id);
    if (isNaN(snippetId))
      return res.status(400).json({ error: "Invalid snippet ID" });

    try {
      const snippet = await repo.findOwnedById(userId, snippetId);
      if (!snippet) return res.status(403).json({ error: "Not snippet owner" });

      res.json(await repo.listSnippetAccess(snippetId));
    } catch (err) {
      logError(
        ctx,
        "Failed to get snippet access list",
        err,
        "snippet_access_list_failed",
      );
      res.status(500).json({ error: "Failed to get snippet access list" });
    }
  });
}
