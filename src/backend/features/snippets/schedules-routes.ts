import type { Request, Response, Router } from "express";
import { getActorTrail } from "../../plugins/actor.js";
import {
  MAX_SCHEDULES_PER_USER,
  type ScheduleInput,
} from "../../../types/snippets/schedules.js";
import { actor, logError } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import type { SnippetRepository } from "./repository.js";
import { getAccessibleSnippet, paramId } from "./route-helpers.js";
import { parseSchedule } from "./schedule-timing.js";
import {
  missingInputs,
  type SnippetScheduleRow,
  type SnippetSchedules,
} from "./schedules.js";

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function registerScheduleRoutes(
  router: Router,
  repo: SnippetRepository,
  schedules: SnippetSchedules,
  ctx: FeatureContext,
): void {
  const handle =
    (status: number, fn: (req: Request, userId: string) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        res.status(status).json(await fn(req, actor(ctx)));
      } catch (error) {
        if (error instanceof Refused) {
          return res.status(error.status).json({ error: error.message });
        }
        logError(
          ctx,
          "Failed to handle a snippet schedule",
          error,
          "snippet_schedule_failed",
        );
        res.status(500).json({ error: "Failed to handle the schedule" });
      }
    };

  async function own(req: Request, userId: string) {
    const id = paramId(req.params.id);
    const row = Number.isInteger(id) ? await schedules.find(id) : null;
    if (row?.userId !== userId) throw new Refused(404, "Schedule not found");
    return row;
  }

  /** The snippet, once the person may run all of this on a schedule. */
  async function check(userId: string, input: ScheduleInput) {
    const snippet = await getAccessibleSnippet(repo, input.snippetId, userId);
    if (!snippet) throw new Refused(404, "Snippet not found");
    if (snippet.isNote) throw new Refused(400, "Notes cannot be run");
    // A key held to some hosts could otherwise reach the rest later.
    if (getActorTrail().apiKeyGrant?.hostIds) {
      throw new Refused(403, "An API key limited to some hosts can't do this");
    }
    if (input.target.type === "hosts") {
      const { hostIds } = input.target;
      const editable = await ctx.hosts.withAccess(hostIds, "edit");
      if (!hostIds.every((id) => editable.has(id))) {
        throw new Refused(403, "Host edit access required");
      }
    }
    return snippet;
  }

  function requireInputs(
    content: string,
    values: Record<string, string>,
  ): void {
    const missing = missingInputs(content, values);
    if (missing.length > 0) {
      throw new Refused(
        400,
        `Every input needs a value: ${missing.join(", ")}`,
      );
    }
  }

  async function audit(
    req: Request,
    action: string,
    row: SnippetScheduleRow,
  ): Promise<void> {
    await ctx.audit.record({
      action,
      resourceType: "snippet",
      resourceId: String(row.snippetId),
      resourceName: row.pinnedName,
      details: JSON.stringify({
        schedule: row.id,
        target: JSON.parse(row.target),
        repeat: JSON.parse(row.repeatRule),
        zone: row.zone,
        enabled: row.enabled,
      }),
      success: true,
      request: req,
    });
  }

  /**
   * @openapi
   * /plugin-api/snippets/schedules:
   *   get:
   *     summary: List the caller's snippet schedules
   *     tags:
   *       - Snippets
   *     parameters:
   *       - in: query
   *         name: snippetId
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Body has schedules, each with its next run and how the last one went.
   */
  router.get(
    "/schedules",
    ctx.rbac.require("view") as never,
    handle(200, async (req, userId) => {
      const snippetId = req.query.snippetId
        ? Number(req.query.snippetId)
        : undefined;
      if (snippetId !== undefined && !Number.isInteger(snippetId)) {
        throw new Refused(400, "Invalid snippet ID");
      }
      const found = await schedules.rows(userId, snippetId);
      return { schedules: await Promise.all(found.map(schedules.view)) };
    }),
  );

  /**
   * @openapi
   * /plugin-api/snippets/schedules:
   *   post:
   *     summary: Run a snippet on a schedule
   *     description: >
   *       Runs as the caller, with their rights at the time of each run. Needs
   *       edit access to every host named. A folder or tag is looked up at
   *       each run. Someone else's snippet runs as it reads now until
   *       use-latest is called. Up to 25 schedules per user, at least 5
   *       minutes apart.
   *     tags:
   *       - Snippets
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [snippetId, target, repeat, zone]
   *             properties:
   *               snippetId:
   *                 type: integer
   *               target:
   *                 type: object
   *                 description: '{type: hosts, hostIds}, {type: folder, folder} or {type: tag, tag}'
   *               repeat:
   *                 type: object
   *                 description: '{kind: every, minutes}, {kind: hourly, minute}, {kind: daily, hour, minute}, {kind: weekly, days, hour, minute} or {kind: cron, line}'
   *               zone:
   *                 type: string
   *                 description: IANA time zone, like America/Chicago.
   *               inputValues:
   *                 type: object
   *                 additionalProperties:
   *                   type: string
   *               timeLimitMinutes:
   *                 type: integer
   *                 default: 10
   *               enabled:
   *                 type: boolean
   *                 default: true
   *     responses:
   *       201:
   *         description: The schedule.
   *       400:
   *         description: Bad timing or target, a note, an input without a value, or too many schedules.
   *       403:
   *         description: No edit access to one of the hosts.
   *       404:
   *         description: Snippet not found.
   */
  router.post(
    "/schedules",
    ctx.rbac.require("view") as never,
    handle(201, async (req, userId) => {
      const parsed = parseSchedule(req.body);
      if ("error" in parsed) throw new Refused(400, parsed.error);
      const snippet = await check(userId, parsed.input);
      requireInputs(snippet.content, parsed.input.inputValues);
      if ((await schedules.rows(userId)).length >= MAX_SCHEDULES_PER_USER) {
        throw new Refused(
          400,
          `You can have up to ${MAX_SCHEDULES_PER_USER} schedules`,
        );
      }
      const row = await schedules.create(userId, parsed.input, snippet);
      await audit(req, "snippets_schedule_create", row);
      return schedules.view(row);
    }),
  );

  /**
   * @openapi
   * /plugin-api/snippets/schedules/{id}:
   *   put:
   *     summary: Change a snippet schedule, or turn it off
   *     description: The body is the same as for creating one. The command another person's snippet was pinned at does not change.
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
   *     responses:
   *       200:
   *         description: The schedule.
   *       400:
   *         description: Bad timing or target, or an input without a value.
   *       403:
   *         description: No edit access to one of the hosts.
   *       404:
   *         description: Schedule or snippet not found.
   */
  router.put(
    "/schedules/:id",
    ctx.rbac.require("view") as never,
    handle(200, async (req, userId) => {
      const current = await own(req, userId);
      const parsed = parseSchedule({
        ...req.body,
        snippetId: current.snippetId,
      });
      if ("error" in parsed) throw new Refused(400, parsed.error);
      // Turning one off always works, whatever it lost since.
      if (parsed.input.enabled) {
        const snippet = await check(userId, parsed.input);
        requireInputs(
          (snippet as { userId?: string }).userId === userId
            ? snippet.content
            : current.pinnedContent,
          parsed.input.inputValues,
        );
      }
      const row = await schedules.change(current, parsed.input);
      await audit(req, "snippets_schedule_update", row);
      return schedules.view(row);
    }),
  );

  /**
   * @openapi
   * /plugin-api/snippets/schedules/{id}/use-latest:
   *   post:
   *     summary: Move a schedule to the snippet as it reads now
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
   *         description: The schedule.
   *       400:
   *         description: An input of the new version has no value.
   *       404:
   *         description: Schedule or snippet not found.
   */
  router.post(
    "/schedules/:id/use-latest",
    ctx.rbac.require("view") as never,
    handle(200, async (req, userId) => {
      const current = await own(req, userId);
      const snippet = await getAccessibleSnippet(
        repo,
        current.snippetId,
        userId,
      );
      if (!snippet) throw new Refused(404, "Snippet not found");
      const view = await schedules.view(current);
      requireInputs(snippet.content, view.inputValues);
      const row = await schedules.useLatest(current, snippet);
      await audit(req, "snippets_schedule_update", row);
      return schedules.view(row);
    }),
  );

  /**
   * @openapi
   * /plugin-api/snippets/schedules/{id}:
   *   delete:
   *     summary: Delete a snippet schedule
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
   *         description: Deleted.
   *       404:
   *         description: Schedule not found.
   */
  router.delete(
    "/schedules/:id",
    ctx.rbac.require("view") as never,
    handle(200, async (req, userId) => {
      const row = await own(req, userId);
      await schedules.remove(row.id);
      await audit(req, "snippets_schedule_delete", row);
      return { success: true };
    }),
  );
}
