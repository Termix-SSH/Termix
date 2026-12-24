import type { Request, Response, Router } from "express";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import {
  MissingSecretsError,
  recordSecretUse,
  type SecretStore,
} from "./secrets.js";
import { extractSecretNames } from "../../../types/snippets/variables.js";
import { getAccessibleSnippet, stringValues } from "./route-helpers.js";
import { actor, logError } from "../shared/requests.js";
import { createRunStore, MAX_RUN_HOSTS, type RunStore } from "./runs.js";

function hostIdList(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const ids = [...new Set(raw.map(Number))];
  if (ids.length > MAX_RUN_HOSTS) return null;
  return ids.every((id) => Number.isSafeInteger(id) && id > 0) ? ids : null;
}

export function registerRunsRoutes(
  router: Router,
  repo: SnippetRepository,
  ctx: FeatureContext,
  secrets?: SecretStore,
  store: RunStore = createRunStore(),
): void {
  /**
   * @openapi
   * /plugin-api/snippets/runs:
   *   post:
   *     summary: Run a snippet on many hosts as a job
   *     description: >
   *       Starts the run and answers at once. Up to 4 hosts run at a time.
   *       The run shows as a job and its results stay in memory for the last
   *       20 runs of each user. Needs edit access to every host.
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [snippetId, hostIds]
   *             properties:
   *               snippetId:
   *                 type: integer
   *               hostIds:
   *                 type: array
   *                 maxItems: 200
   *                 items:
   *                   type: integer
   *               inputValues:
   *                 type: object
   *                 additionalProperties:
   *                   type: string
   *     responses:
   *       202:
   *         description: The run started. Body has runId and jobId.
   *       400:
   *         description: Missing or bad ids, the snippet is a note, or a secret is missing (code MISSING_SECRETS).
   *       403:
   *         description: No edit access to one of the hosts.
   *       404:
   *         description: Snippet not found.
   *       500:
   *         description: Internal error.
   */
  router.post("/runs", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const { snippetId, hostIds, inputValues } = req.body ?? {};
    const ids = hostIdList(hostIds);
    const snippetNumber = Number(snippetId);
    if (!Number.isSafeInteger(snippetNumber) || snippetNumber < 1 || !ids) {
      return res
        .status(400)
        .json({ error: "Snippet ID and 1 to 200 host IDs are required" });
    }
    try {
      const snippet = await getAccessibleSnippet(repo, snippetNumber, userId);
      if (!snippet) return res.status(404).json({ error: "Snippet not found" });
      if (snippet.isNote) {
        return res
          .status(400)
          .json({ error: "Notes cannot be executed on a host" });
      }

      const hosts: { id: number; name: string }[] = [];
      for (const id of ids) {
        const access = await ctx.hosts.checkAccess(id, "edit");
        if (!access.hasAccess) {
          return res.status(403).json({ error: "Host edit access required" });
        }
        const host = await ctx.hosts.get(id);
        hosts.push({ id, name: host?.name || host?.ip || `#${id}` });
      }

      let secretValues: Record<string, string> = {};
      const secretNames = extractSecretNames(snippet.content);
      if (secretNames.length > 0) {
        try {
          secretValues = secrets
            ? await secrets.resolve(userId, secretNames)
            : {};
          await recordSecretUse(ctx, req, secretNames, snippet.id, true);
        } catch (err) {
          if (!(err instanceof MissingSecretsError)) throw err;
          await recordSecretUse(ctx, req, secretNames, snippet.id, false);
          return res.status(400).json({
            error: err.message,
            code: "MISSING_SECRETS",
            missing: err.names,
          });
        }
      }

      const { run } = store.start(ctx, {
        userId,
        snippet: {
          id: snippet.id,
          name: snippet.name,
          content: snippet.content,
        },
        hosts,
        inputValues: stringValues(inputValues),
        secretValues,
      });
      res.status(202).json({ runId: run.id, jobId: run.jobId });
    } catch (err) {
      logError(ctx, "Failed to start snippet run", err, "snippet_run_failed");
      res.status(500).json({ error: "Failed to start snippet run" });
    }
  });

  /**
   * @openapi
   * /plugin-api/snippets/runs:
   *   get:
   *     summary: List the caller's recent many-host runs
   *     description: The last 20 runs started by hand and the last 20 scheduled ones (those have scheduleId), newest first, with each host's result. Kept in memory only.
   *     tags:
   *       - Snippets
   *     responses:
   *       200:
   *         description: Body has runs.
   */
  router.get("/runs", (_req: Request, res: Response) => {
    res.json({ runs: store.list(actor(ctx)) });
  });

  /**
   * @openapi
   * /plugin-api/snippets/runs/{id}:
   *   get:
   *     summary: Get one of the caller's runs
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The run with each host's state, exit code and output.
   *       404:
   *         description: No such run for this user.
   */
  router.get("/runs/:id", (req: Request, res: Response) => {
    const found = store.get(actor(ctx), String(req.params.id));
    if (!found) return res.status(404).json({ error: "Run not found" });
    res.json(found);
  });
}
