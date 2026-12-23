import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import { extractSnippetReorderUpdates } from "./reorder.js";
import { actor, logError } from "../shared/requests.js";
import { isNonEmptyString } from "../../utils/values.js";

export function registerFoldersRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
): void {
  /**
   * @openapi
   * /plugin-api/snippets/folders:
   *   get:
   *     summary: List the current user's snippet folders
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: A list of snippet folders.
   */
  router.get(
    "/folders",
    ctx.rbac.require("view") as never,
    async (_req: Request, res: Response) => {
      const userId = actor(ctx);
      try {
        res.json(await repo.listFolders(userId));
      } catch (err) {
        logError(
          ctx,
          "Failed to fetch snippet folders",
          err,
          "snippet_folder_list_failed",
        );
        res.status(500).json({ error: "Failed to fetch snippet folders" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/folders:
   *   post:
   *     summary: Create a snippet folder
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               color:
   *                 type: string
   *               icon:
   *                 type: string
   *     responses:
   *       201:
   *         description: Snippet folder created.
   *       400:
   *         description: Folder name is required.
   *       409:
   *         description: A folder with this name already exists.
   */
  router.post(
    "/folders",
    ctx.rbac.require("create") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const { name, color, icon } = req.body ?? {};

      if (!isNonEmptyString(name)) {
        return res.status(400).json({ error: "Folder name is required" });
      }

      try {
        const created = await repo.createFolder(userId, name, color, icon);
        if (!created) {
          return res
            .status(409)
            .json({ error: "Folder with this name already exists" });
        }
        res.status(201).json(created);
      } catch (err) {
        logError(
          ctx,
          "Failed to create snippet folder",
          err,
          "snippet_folder_create_failed",
        );
        res.status(500).json({ error: "Failed to create snippet folder" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/folders/{name}/metadata:
   *   put:
   *     summary: Update a snippet folder's color or icon
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: name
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
   *               color:
   *                 type: string
   *               icon:
   *                 type: string
   *     responses:
   *       200:
   *         description: Snippet folder metadata updated.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Folder not found.
   */
  router.put(
    "/folders/:name/metadata",
    ctx.rbac.require("edit") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const name = Array.isArray(req.params.name)
        ? req.params.name[0]
        : req.params.name;
      const { color, icon } = req.body ?? {};

      if (!name) return res.status(400).json({ error: "Invalid request" });

      try {
        const updated = await repo.updateFolderMetadata(
          userId,
          decodeURIComponent(name),
          color,
          icon,
        );
        if (!updated)
          return res.status(404).json({ error: "Folder not found" });
        res.json(updated);
      } catch (err) {
        logError(
          ctx,
          "Failed to update snippet folder metadata",
          err,
          "snippet_folder_metadata_update_failed",
        );
        res
          .status(500)
          .json({ error: "Failed to update snippet folder metadata" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/folders/rename:
   *   put:
   *     summary: Rename a snippet folder
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               oldName:
   *                 type: string
   *               newName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Folder renamed.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Folder not found.
   *       409:
   *         description: A folder with the new name already exists.
   */
  router.put(
    "/folders/rename",
    ctx.rbac.require("edit") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const { oldName, newName } = req.body ?? {};

      if (!isNonEmptyString(oldName) || !isNonEmptyString(newName)) {
        return res.status(400).json({ error: "Invalid request" });
      }

      try {
        const result = await repo.renameFolder(userId, oldName, newName);
        if (result.status === "missing") {
          return res.status(404).json({ error: "Folder not found" });
        }
        if (result.status === "conflict") {
          return res
            .status(409)
            .json({ error: "Folder with new name already exists" });
        }
        res.json({ success: true, oldName, newName });
      } catch (err) {
        logError(
          ctx,
          "Failed to rename snippet folder",
          err,
          "snippet_folder_rename_failed",
        );
        res.status(500).json({ error: "Failed to rename snippet folder" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/folders/{name}:
   *   delete:
   *     summary: Delete a snippet folder
   *     description: Moves the folder's snippets to the root instead of deleting them.
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: name
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Snippet folder deleted.
   *       400:
   *         description: Invalid request.
   */
  router.delete(
    "/folders/:name",
    ctx.rbac.require("delete") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const name = Array.isArray(req.params.name)
        ? req.params.name[0]
        : req.params.name;

      if (!name) return res.status(400).json({ error: "Invalid request" });

      try {
        const folderName = decodeURIComponent(name);
        await repo.deleteFolder(userId, folderName);
        res.json({ success: true });
      } catch (err) {
        logError(
          ctx,
          "Failed to delete snippet folder",
          err,
          "snippet_folder_delete_failed",
        );
        res.status(500).json({ error: "Failed to delete snippet folder" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/reorder:
   *   put:
   *     summary: Bulk update the order and folder of snippets
   *     description: Accepts a "snippets" array, and the legacy "updates" key.
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               snippets:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     id:
   *                       type: integer
   *                     order:
   *                       type: integer
   *                     folder:
   *                       type: string
   *     responses:
   *       200:
   *         description: Snippets reordered.
   *       400:
   *         description: Invalid request.
   */
  router.put(
    "/reorder",
    ctx.rbac.require("edit") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const updates = extractSnippetReorderUpdates(req.body);

      if (!updates || updates.length === 0) {
        return res
          .status(400)
          .json({ error: "snippets array is required and must not be empty" });
      }

      try {
        await repo.reorderSnippets(userId, updates);
        res.json({ success: true, updated: updates.length });
      } catch (err) {
        logError(
          ctx,
          "Failed to reorder snippets",
          err,
          "snippet_reorder_failed",
        );
        res.status(500).json({ error: "Failed to reorder snippets" });
      }
    },
  );
}
