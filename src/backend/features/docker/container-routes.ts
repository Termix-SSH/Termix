import type { Request, Response, Router } from "express";
import {
  CONTAINER_ACTIONS,
  listFormat,
  parseContainerList,
  allStatsFormat,
  parseAllContainerStats,
  parseContainerStats,
  statsFormat,
  type ContainerAction,
} from "../../hosts/scripts/index.js";
import { containerCommand } from "./docker-cli.js";
import { runsTermix } from "./self.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import { DOCKER_TIMESTAMP_RE } from "./helpers.js";
import { sendFailure } from "../shared/responses.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { type FeatureLogger } from "../shared/logger.js";

function notFound(error: unknown): boolean {
  return getErrorMessage(error, "").includes("No such container");
}

/** Listing, reading and acting on containers. */
export function registerContainerRoutes(
  router: Router,
  {
    sessions,
    log,
    sessionOf,
    refused,
    runAction,
  }: {
    sessions: DockerSessions;
    log: FeatureLogger;
    sessionOf: (req: Request, res: Response) => DockerSession | null;
    refused: (error: unknown, res: Response) => boolean;
    runAction: (
      actionId: string,
      session: DockerSession,
      containerId: string,
      input?: Record<string, unknown>,
    ) => Promise<void>;
  },
) {
  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}:
   *   get:
   *     summary: List all containers
   *     description: Lists the containers on the session's host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: all
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: A list of containers.
   *       400:
   *         description: SSH session not found or not connected.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to list containers.
   */
  router.get("/containers/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const all = req.query.all !== "false";
    try {
      const output = await sessions.run(session, () =>
        sessions.exec(
          session,
          containerCommand(
            session.cli,
            `ps ${all ? "-a " : ""}--format ${listFormat(session.isWindows)}`,
            session.isWindows,
          ),
        ),
      );
      res.json(
        parseContainerList(output).map((container) =>
          runsTermix(container.id) ? { ...container, self: true } : container,
        ),
      );
    } catch (error) {
      log.error("Failed to list Docker containers", error, {
        hostId: session.hostId,
      });
      sendFailure(res, error, "Failed to list containers");
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}:
   *   get:
   *     summary: Get container details
   *     description: The container's inspect output.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Container details.
   *       400:
   *         description: SSH session not found or not connected.
   *       404:
   *         description: Container not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to get container details.
   */
  router.get("/containers/:sessionId/:containerId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const { containerId } = req.params;
    try {
      const output = await sessions.run(session, () =>
        sessions.exec(
          session,
          containerCommand(
            session.cli,
            `inspect ${containerId}`,
            session.isWindows,
          ),
        ),
      );
      const details = JSON.parse(output) as unknown[];
      if (details?.length > 0) {
        res.json(details[0]);
      } else {
        res
          .status(404)
          .json({ error: "Container not found", code: "CONTAINER_NOT_FOUND" });
      }
    } catch (error) {
      if (notFound(error)) {
        return res
          .status(404)
          .json({ error: "Container not found", code: "CONTAINER_NOT_FOUND" });
      }
      log.error("Failed to get container details", error, {
        hostId: session.hostId,
        containerId,
      });
      sendFailure(res, error, "Failed to get container details");
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}/{action}:
   *   post:
   *     summary: Start, stop, restart, pause or unpause a container
   *     description: Runs the container action on the session's host.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: action
   *         required: true
   *         schema:
   *           type: string
   *           enum: [start, stop, restart, pause, unpause]
   *     responses:
   *       200:
   *         description: The action ran.
   *       400:
   *         description: SSH session not found or not connected.
   *       404:
   *         description: Container not found, or an unknown action.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: The action failed.
   */
  router.post(
    "/containers/:sessionId/:containerId/:action",
    async (req, res) => {
      const action = req.params.action as ContainerAction;
      if (!CONTAINER_ACTIONS.includes(action)) {
        return res.status(404).json({ error: "Unknown container action" });
      }
      const session = sessionOf(req, res);
      if (!session) return;
      const { containerId } = req.params;
      try {
        log.info("Docker container operation", {
          hostId: session.hostId,
          containerId,
          action,
        });
        await runAction(`docker.${action}-container`, session, containerId);
        res.json({ success: true, message: `Container ${action} succeeded` });
      } catch (error) {
        if (refused(error, res)) return;
        if (notFound(error)) {
          return res.status(404).json({
            success: false,
            error: "Container not found",
            code: "CONTAINER_NOT_FOUND",
          });
        }
        log.error(`Failed to ${action} container`, error, {
          hostId: session.hostId,
          containerId,
        });
        sendFailure(res, error, `Failed to ${action} container`, {
          success: false,
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}/remove:
   *   delete:
   *     summary: Remove container
   *     description: Removes a container, optionally by force.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: force
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Container removed.
   *       400:
   *         description: Session not found, or the container is running and force was not set.
   *       404:
   *         description: Container not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to remove container.
   */
  router.delete(
    "/containers/:sessionId/:containerId/remove",
    async (req, res) => {
      const session = sessionOf(req, res);
      if (!session) return;
      const { containerId } = req.params;
      const force = req.query.force === "true";
      try {
        log.info("Docker container operation", {
          hostId: session.hostId,
          containerId,
          action: "remove",
        });
        await runAction("docker.remove-container", session, containerId, {
          force,
        });
        res.json({ success: true, message: "Container removed successfully" });
      } catch (error) {
        if (refused(error, res)) return;
        if (notFound(error)) {
          return res.status(404).json({
            success: false,
            error: "Container not found",
            code: "CONTAINER_NOT_FOUND",
          });
        }
        if (
          getErrorMessage(error, "").includes(
            "cannot remove a running container",
          )
        ) {
          return res.status(400).json({
            success: false,
            error:
              "Cannot remove a running container. Stop it first or use force.",
            code: "CONTAINER_RUNNING",
          });
        }
        log.error("Failed to remove container", error, {
          hostId: session.hostId,
          containerId,
        });
        sendFailure(res, error, "Failed to remove container", {
          success: false,
        });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}/logs:
   *   get:
   *     summary: Get container logs
   *     description: The container's log output.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: tail
   *         schema:
   *           type: integer
   *       - in: query
   *         name: timestamps
   *         schema:
   *           type: boolean
   *       - in: query
   *         name: since
   *         schema:
   *           type: string
   *       - in: query
   *         name: until
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Container logs.
   *       400:
   *         description: SSH session not found or not connected.
   *       404:
   *         description: Container not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to get container logs.
   */
  router.get("/containers/:sessionId/:containerId/logs", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const { containerId } = req.params;
    const tail = req.query.tail ? parseInt(String(req.query.tail), 10) : 100;
    const since = typeof req.query.since === "string" ? req.query.since : "";
    const until = typeof req.query.until === "string" ? req.query.until : "";

    let command = containerCommand(
      session.cli,
      `logs ${containerId}`,
      session.isWindows,
    );
    if (tail && tail > 0) command += ` --tail ${Math.floor(tail)}`;
    if (req.query.timestamps === "true") command += " --timestamps";
    if (since && DOCKER_TIMESTAMP_RE.test(since))
      command += ` --since ${since}`;
    if (until && DOCKER_TIMESTAMP_RE.test(until))
      command += ` --until ${until}`;
    command += " 2>&1";

    try {
      const read = await sessions.run(session, () =>
        sessions.logs(session, command),
      );
      res.json({ success: true, ...read });
    } catch (error) {
      if (notFound(error)) {
        return res.status(404).json({
          success: false,
          error: "Container not found",
          code: "CONTAINER_NOT_FOUND",
        });
      }
      log.error("Failed to get container logs", error, {
        hostId: session.hostId,
        containerId,
      });
      sendFailure(res, error, "Failed to get container logs", {
        success: false,
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/containers/{sessionId}/{containerId}/stats:
   *   get:
   *     summary: Get container stats
   *     description: One sample of the container's CPU, memory, network and block IO.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: containerId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Container stats.
   *       400:
   *         description: SSH session not found or not connected.
   *       404:
   *         description: Container not found.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to get container stats.
   */
  router.get("/containers/:sessionId/:containerId/stats", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const { containerId } = req.params;
    const format = statsFormat(session.isWindows);
    try {
      const output = await sessions.run(session, () =>
        sessions.exec(
          session,
          containerCommand(
            session.cli,
            `stats ${containerId} --no-stream --format ${format}`,
            session.isWindows,
          ),
        ),
      );
      res.json(parseContainerStats(output));
    } catch (error) {
      if (notFound(error)) {
        return res.status(404).json({
          success: false,
          error: "Container not found",
          code: "CONTAINER_NOT_FOUND",
        });
      }
      log.error("Failed to get container stats", error, {
        hostId: session.hostId,
        containerId,
      });
      sendFailure(res, error, "Failed to get container stats", {
        success: false,
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/stats/{sessionId}:
   *   get:
   *     summary: CPU and memory of every running container
   *     description: One docker stats call over all running containers, for the container table.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: One entry per running container, keyed by id.
   *       400:
   *         description: SSH session not found or not connected.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: Failed to get container stats.
   */
  router.get("/stats/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    try {
      const output = await sessions.run(session, () =>
        sessions.exec(
          session,
          containerCommand(
            session.cli,
            `stats --no-stream --format ${allStatsFormat(session.isWindows)}`,
            session.isWindows,
          ),
        ),
      );
      res.json(parseAllContainerStats(output));
    } catch (error) {
      log.error("Failed to get container stats", error, {
        hostId: session.hostId,
      });
      sendFailure(res, error, "Failed to get container stats", {
        success: false,
      });
    }
  });
}
