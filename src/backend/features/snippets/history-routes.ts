import type { Request, Response, Router } from "express";
import {
  changedFields,
  editConflict,
  snippetEditVersion,
  withEditLock,
} from "../../edits/edit-version.js";
import { actor, logError } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import type { SnippetHistory } from "./history.js";
import type { SnippetRepository } from "./repository.js";
import { getAccessibleSnippet, paramId } from "./route-helpers.js";

export function registerHistoryRoutes(
  router: Router,
  repo: SnippetRepository,
  history: SnippetHistory,
  ctx: FeatureContext,
): void {
  /**
   * @openapi
   * /plugin-api/snippets/{id}/versions:
   *   get:
   *     summary: List the earlier versions of a snippet
   *     description: Anyone who can see the snippet sees its history. Newest first, up to 50.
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
   *         description: Body has versions.
   *       404:
   *         description: Snippet not found.
   */
  router.get(
    "/:id/versions",
    ctx.rbac.require("view") as never,
    async (req: Request, res: Response) => {
      const snippetId = paramId(req.params.id);
      try {
        const snippet = Number.isInteger(snippetId)
          ? await getAccessibleSnippet(repo, snippetId, actor(ctx))
          : null;
        if (!snippet)
          return res.status(404).json({ error: "Snippet not found" });
        res.json({ versions: await history.list(snippetId) });
      } catch (err) {
        logError(
          ctx,
          "Failed to list snippet versions",
          err,
          "snippet_history_failed",
        );
        res.status(500).json({ error: "Failed to list snippet versions" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/snippets/{id}/versions/{versionId}/restore:
   *   post:
   *     summary: Put a snippet back to an earlier version
   *     description: Only someone who can edit the snippet. What it read until now is kept as a version of its own.
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: versionId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               editVersion:
   *                 type: object
   *     responses:
   *       200:
   *         description: The restored snippet.
   *       404:
   *         description: Snippet or version not found.
   *       409:
   *         description: The snippet changed since editVersion was read (code EDIT_CONFLICT).
   */
  router.post(
    "/:id/versions/:versionId/restore",
    ctx.rbac.require("edit") as never,
    async (req: Request, res: Response) => {
      const userId = actor(ctx);
      const snippetId = paramId(req.params.id);
      const versionId = paramId(req.params.versionId);
      try {
        const result = await withEditLock(`snippet:${snippetId}`, async () => {
          const stored = Number.isInteger(snippetId)
            ? await repo.findOwnedById(userId, snippetId)
            : null;
          const version =
            stored && Number.isInteger(versionId)
              ? await history.find(snippetId, versionId)
              : null;
          if (!stored || !version) return null;
          const editVersion = await snippetEditVersion(stored);
          const changed = changedFields(req.body?.editVersion, editVersion);
          if (changed)
            return { changed, current: { ...stored, editVersion } };
          return repo.updateSnippet(userId, snippetId, {
            content: version.content,
            description: version.description,
          });
        });
        if (!result)
          return res.status(404).json({ error: "Version not found" });
        if ("changed" in result)
          return res
            .status(409)
            .json(editConflict(result.changed, result.current));
        res.json({
          ...result.updated,
          editVersion: await snippetEditVersion(result.updated),
        });
      } catch (err) {
        logError(
          ctx,
          "Failed to restore snippet version",
          err,
          "snippet_restore_failed",
        );
        res.status(500).json({ error: "Failed to restore snippet version" });
      }
    },
  );
}
