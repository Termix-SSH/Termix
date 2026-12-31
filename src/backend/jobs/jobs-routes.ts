import express, { type Request, type Response } from "express";
import { AuthManager } from "../auth/auth-manager.js";
import { bindStream } from "../auth/socket-sessions.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { databaseLogger } from "../logging/logger.js";
import { jobs, JOBS_TOPIC } from "./jobs.js";
import { userEvents } from "../http/user-events.js";

const authenticateJWT = AuthManager.getInstance().createAuthMiddleware();

type AuthedRequest = Request & { userId: string };

function failed(res: Response, error: unknown, operation: string): void {
  databaseLogger.error("Jobs route failed", error, { operation });
  res.status(500).json({ error: "Request failed" });
}

/**
 * @openapi
 * /jobs:
 *   get:
 *     summary: List your jobs
 *     description: Running jobs and the last 20 finished ones. Only your own.
 *     tags:
 *       - Jobs
 *     responses:
 *       200:
 *         description: Your jobs, newest first.
 */
export const jobsRouter = express.Router();
jobsRouter.use(authenticateJWT);

jobsRouter.get("/", async (req: Request, res: Response) => {
  try {
    res.json({ jobs: await jobs.list((req as AuthedRequest).userId) });
  } catch (error) {
    failed(res, error, "jobs_list");
  }
});

/**
 * @openapi
 * /jobs/{id}/stop:
 *   post:
 *     summary: Stop one of your jobs
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Stopping. }
 *       404: { description: No such job of yours. }
 *       409: { description: The job can't be stopped. }
 */
jobsRouter.post("/:id/stop", async (req: Request, res: Response) => {
  try {
    const result = await jobs.stop(
      (req as AuthedRequest).userId,
      String(req.params.id),
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Can't be stopped" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_stop");
  }
});

/**
 * @openapi
 * /jobs/{id}/retry:
 *   post:
 *     summary: Try one of your failed jobs again
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Started again. }
 *       404: { description: No such job of yours. }
 *       409: { description: The job can't be tried again. }
 */
jobsRouter.post("/:id/retry", async (req: Request, res: Response) => {
  try {
    const result = await jobs.retry(
      (req as AuthedRequest).userId,
      String(req.params.id),
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Can't try again" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_retry");
  }
});

/**
 * @openapi
 * /jobs/{id}/cleanup:
 *   post:
 *     summary: Remove what a stopped job left behind
 *     description: For a stopped file copy, deletes the partly written files at the destination.
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Cleaned up. }
 *       404: { description: No such job of yours. }
 *       409: { description: Nothing to clean up. }
 */
jobsRouter.post("/:id/cleanup", async (req: Request, res: Response) => {
  try {
    const result = await jobs.cleanup(
      (req as AuthedRequest).userId,
      String(req.params.id),
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Nothing to clean up" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_cleanup");
  }
});

/**
 * @openapi
 * /jobs/{id}/seen:
 *   post:
 *     summary: Mark a finished job as seen
 *     description: A failed or stopped job stays in the bottom bar until its owner opens it.
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Marked. }
 *       404: { description: No such job of yours. }
 */
jobsRouter.post("/:id/seen", (req: Request, res: Response) => {
  if (!jobs.seen((req as AuthedRequest).userId, String(req.params.id))) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json({ ok: true });
});

const TOPICS: Record<string, string | null> = {
  [JOBS_TOPIC]: null,
  alerts: "alerts.use",
  tunnels: "tunnels.use",
};

/**
 * @openapi
 * /events:
 *   get:
 *     summary: Stream live events for the signed in user
 *     description: Server-sent events, one stream per window. topics is a comma list of jobs, alerts and tunnels. Sends what each topic has first, then every change.
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: query
 *         name: topics
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: An event stream.
 */
export const eventsRouter = express.Router();
eventsRouter.use(authenticateJWT);

eventsRouter.get("/", async (req: Request, res: Response) => {
  const userId = (req as AuthedRequest).userId;
  const asked = String(req.query.topics ?? JOBS_TOPIC)
    .split(",")
    .map((topic) => topic.trim())
    .filter(
      (topic, index, all) => topic in TOPICS && all.indexOf(topic) === index,
    );
  const topics: string[] = [];
  try {
    for (const topic of asked) {
      const permission = TOPICS[topic];
      if (
        !permission ||
        (await PermissionManager.getInstance().hasPermission(
          userId,
          permission,
        ))
      ) {
        topics.push(topic);
      }
    }
  } catch (error) {
    return failed(res, error, "events_open");
  }
  bindStream(req, res);
  await userEvents.open(req, res, userId, topics);
});

/**
 * @openapi
 * /jobs/{id}/pause:
 *   post:
 *     summary: Change the transfer state of one of your jobs
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Pause accepted. }
 *       404: { description: No such job of yours. }
 *       409: { description: The job can't be paused. }
 */
jobsRouter.post("/:id/pause", async (req: Request, res: Response) => {
  try {
    const result = await jobs.setPaused(
      (req as AuthedRequest).userId,
      String(req.params.id),
      true,
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Can't be paused" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_pause");
  }
});

/**
 * @openapi
 * /jobs/{id}/resume:
 *   post:
 *     summary: Change the transfer state of one of your jobs
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Resume accepted. }
 *       404: { description: No such job of yours. }
 *       409: { description: The job can't be resumed. }
 */
jobsRouter.post("/:id/resume", async (req: Request, res: Response) => {
  try {
    const result = await jobs.setPaused(
      (req as AuthedRequest).userId,
      String(req.params.id),
      false,
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Can't be resumed" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_resume");
  }
});

/**
 * @openapi
 * /jobs/{id}/speed:
 *   post:
 *     summary: Give one of your running transfers its own speed
 *     tags:
 *       - Jobs
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               limit: { type: integer, nullable: true, description: "Bytes per second. 0 is no limit, null is your default" }
 *     responses:
 *       200: { description: Applies from now on. }
 *       400: { description: Not a valid speed. }
 *       404: { description: No such job of yours. }
 *       409: { description: The job has no speed to set. }
 */
jobsRouter.post("/:id/speed", async (req: Request, res: Response) => {
  const limit = req.body?.limit ?? null;
  if (limit !== null && !(Number.isSafeInteger(limit) && limit >= 0))
    return res.status(400).json({ error: "Invalid speed limit" });
  try {
    const result = await jobs.setSpeedLimit(
      (req as AuthedRequest).userId,
      String(req.params.id),
      limit,
    );
    if (result === null) return res.status(404).json({ error: "Not found" });
    if (!result) return res.status(409).json({ error: "Can't set the speed" });
    res.json({ ok: true });
  } catch (error) {
    failed(res, error, "jobs_speed");
  }
});
