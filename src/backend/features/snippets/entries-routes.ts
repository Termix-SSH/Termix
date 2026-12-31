import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import { importSnippets } from "./bulk-import.js";
import {
  sortSnippets,
  getAccessibleSnippet,
  snippetFieldError,
} from "./route-helpers.js";
import { actor, logError } from "../shared/requests.js";
import {
  changedFields,
  editConflict,
  snippetEditVersion,
  withEditLock,
} from "../../edits/edit-version.js";
import { isNonEmptyString } from "../../utils/values.js";

export function registerEntriesRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
): void {
  /**
   * @openapi
   * /plugin-api/snippets/export:
   *   get:
   *     summary: Export every snippet and folder as JSON
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: Export object with snippets and folders arrays.
   */
  router.get(
    "/export",
    ctx.rbac.require("view") as never,
    async (_req: Request, res: Response) => {
      const userId = actor(ctx);
      try {
        const allSnippets = await repo.listSnippetsForExport(userId);
        const allFolders = await repo.listFolders(userId);

        res.json({
          snippets: allSnippets.map((s) => ({
            name: s.name,
            content: s.content,
            description: s.description,
            folder: s.folder,
            order: s.order,
            hostFilter: s.hostFilter,
            isNote: !!s.isNote,
          })),
          folders: allFolders.map((f) => ({
            name: f.name,
            color: f.color,
            icon: f.icon,
          })),
        });
      } catch (err) {
        logError(
          ctx,
          "Failed to export snippets",
          err,
          "snippet_export_failed",
        );
        res.status(500).json({ error: "Failed to export snippets" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/bulk-import:
   *   post:
   *     summary: Import snippets and folders from JSON
   *     description: Existing folders are skipped. Existing snippets, matched by name and folder, are skipped or overwritten.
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
   *               folders:
   *                 type: array
   *                 items:
   *                   type: object
   *               overwrite:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Import results with counts.
   *       400:
   *         description: Invalid request body.
   */
  router.post(
    "/bulk-import",
    ctx.rbac.require("create") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const {
        snippets: snippetsToImport,
        folders: foldersToImport,
        overwrite,
      } = req.body ?? {};

      if (!Array.isArray(snippetsToImport) && !Array.isArray(foldersToImport)) {
        return res
          .status(400)
          .json({ error: "snippets or folders array is required" });
      }

      try {
        const results = await importSnippets(
          repo,
          userId,
          snippetsToImport,
          foldersToImport,
          !!overwrite,
        );
        res.json({ success: true, ...results });
      } catch (err) {
        logError(
          ctx,
          "Failed to bulk import snippets",
          err,
          "snippet_bulk_import_failed",
        );
        res.status(500).json({ error: "Failed to import snippets" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets:
   *   get:
   *     summary: List the current user's visible snippets
   *     description: Owned snippets plus snippets shared with the caller directly or through a role, tagged with isShared.
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: A list of snippets.
   */
  router.get(
    "/",
    ctx.rbac.require("view") as never,
    async (_req: Request, res: Response) => {
      const userId = actor(ctx);
      try {
        const owned = await repo.listOwnedSnippets(userId);
        const roleIds = await repo.listUserRoleIds(userId);
        const shared = await repo.listVisibleSharedSnippets(userId, roleIds);

        const visible = new Map<number, Record<string, unknown>>();
        for (const snippet of owned) {
          visible.set(snippet.id, {
            ...snippet,
            isShared: false,
            editVersion: await snippetEditVersion(snippet),
          });
        }
        for (const snippet of shared) {
          if (visible.has(snippet.id)) continue;
          visible.set(snippet.id, { ...snippet, isShared: true });
        }

        res.json(
          Array.from(visible.values()).sort((a, b) =>
            sortSnippets(
              a as { folder: string | null; order: number; updatedAt: string },
              b as { folder: string | null; order: number; updatedAt: string },
            ),
          ),
        );
      } catch (err) {
        logError(ctx, "Failed to fetch snippets", err, "snippet_list_failed");
        res.status(500).json({ error: "Failed to fetch snippets" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/shared:
   *   get:
   *     summary: List snippets shared with the current user
   *     description: Registered before /:id so the literal path "shared" is not swallowed by the id parameter.
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: Snippets shared with the caller.
   */
  router.get("/shared", async (_req: Request, res: Response) => {
    const userId = actor(ctx);
    try {
      const roleIds = await repo.listUserRoleIds(userId);
      const sharedSnippets = await repo.listSharedSnippets(userId, roleIds);
      res.json({ sharedSnippets });
    } catch (err) {
      logError(
        ctx,
        "Failed to get shared snippets",
        err,
        "shared_snippets_list_failed",
      );
      res.status(500).json({ error: "Failed to get shared snippets" });
    }
  });

  /**
   * @openapi
   * /plugin-api/snippets/{id}:
   *   get:
   *     summary: Get one snippet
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
   *         description: The requested snippet.
   *       400:
   *         description: Invalid request parameters.
   *       404:
   *         description: Snippet not found.
   */
  router.get(
    "/:id",
    ctx.rbac.require("view") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const id = String(req.params.id);
      const snippetId = parseInt(id, 10);

      if (isNaN(snippetId)) {
        return res.status(400).json({ error: "Invalid request parameters" });
      }

      try {
        const result = await getAccessibleSnippet(repo, snippetId, userId);
        if (!result)
          return res.status(404).json({ error: "Snippet not found" });
        res.json({ ...result, editVersion: await snippetEditVersion(result) });
      } catch (err) {
        logError(ctx, "Failed to fetch snippet", err, "snippet_get_failed");
        res.status(500).json({ error: "Failed to fetch snippet" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets:
   *   post:
   *     summary: Create a snippet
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
   *               content:
   *                 type: string
   *               description:
   *                 type: string
   *               folder:
   *                 type: string
   *               order:
   *                 type: integer
   *               isNote:
   *                 type: boolean
   *                 description: When true, the snippet is a note (copy/paste only, not directly executable on a host).
   *     responses:
   *       201:
   *         description: Snippet created.
   *       400:
   *         description: Name and content are required.
   */
  router.post(
    "/",
    ctx.rbac.require("create") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const { name, content, description, folder, order, hostFilter, isNote } =
        req.body ?? {};

      if (!isNonEmptyString(name) || !isNonEmptyString(content)) {
        return res.status(400).json({ error: "Name and content are required" });
      }
      const problem = snippetFieldError(req.body);
      if (problem) return res.status(400).json({ error: problem });

      try {
        const result = await repo.createSnippet(userId, {
          name,
          content,
          description,
          folder,
          order,
          hostFilter,
          isNote,
        });
        res.status(201).json(result);
      } catch (err) {
        logError(ctx, "Failed to create snippet", err, "snippet_create_failed");
        res.status(500).json({ error: "Failed to create snippet" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}:
   *   put:
   *     summary: Update a snippet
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
   *               name:
   *                 type: string
   *               content:
   *                 type: string
   *               description:
   *                 type: string
   *               folder:
   *                 type: string
   *               order:
   *                 type: integer
   *               isNote:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: The updated snippet.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Snippet not found.
   *       409:
   *         description: The snippet changed since editVersion was read. The answer has code EDIT_CONFLICT, the changed field names and the current snippet.
   */
  router.put(
    "/:id",
    ctx.rbac.require("edit") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const id = String(req.params.id);
      if (!id) return res.status(400).json({ error: "Invalid request" });
      const problem = snippetFieldError(req.body ?? {});
      if (problem) return res.status(400).json({ error: problem });

      try {
        const snippetId = parseInt(id, 10);
        const body = req.body ?? {};
        const result = await withEditLock(`snippet:${snippetId}`, async () => {
          if (body.editVersion !== undefined) {
            const stored = await repo.findOwnedById(userId, snippetId);
            if (!stored) return null;
            const editVersion = await snippetEditVersion(stored);
            const changed = changedFields(body.editVersion, editVersion);
            if (changed)
              return { changed, current: { ...stored, editVersion } };
          }
          return repo.updateSnippet(userId, snippetId, body);
        });
        if (!result)
          return res.status(404).json({ error: "Snippet not found" });
        if ("changed" in result)
          return res
            .status(409)
            .json(editConflict(result.changed, result.current));
        res.json({
          ...result.updated,
          editVersion: await snippetEditVersion(result.updated),
        });
      } catch (err) {
        logError(ctx, "Failed to update snippet", err, "snippet_update_failed");
        res.status(500).json({ error: "Failed to update snippet" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}:
   *   delete:
   *     summary: Delete a snippet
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
   *         description: Snippet deleted.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Snippet not found.
   */
  router.delete(
    "/:id",
    ctx.rbac.require("delete") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const id = String(req.params.id);
      if (!id) return res.status(400).json({ error: "Invalid request" });

      try {
        const existing = await repo.deleteSnippet(userId, parseInt(id, 10));
        if (!existing)
          return res.status(404).json({ error: "Snippet not found" });
        res.json({ success: true });
      } catch (err) {
        logError(ctx, "Failed to delete snippet", err, "snippet_delete_failed");
        res.status(500).json({ error: "Failed to delete snippet" });
      }
    },
  );
}
