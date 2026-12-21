import { detectPlatform } from "../../../hosts/commands.js";
import type { Router } from "express";
import { managerHandler } from "./route-helpers.js";
import type { ManagerRoutesDeps } from "./types.js";
import { registerSimpleReadRoutes } from "./simple-reads.js";
import { registerHealthRoutes } from "./health.js";
import { registerLiveRoutes } from "./live.js";
import { registerProcessSignalRoutes } from "./process-signal.js";

/**
 * Registers the platform probe and every manager route under
 * /host-metrics/managers. All of them run on demand, never on a poll.
 */
export function registerManagerRoutes(
  app: Router,
  deps: ManagerRoutesDeps,
): void {
  const { validateHostId } = deps;

  /**
   * @openapi
   * /plugin-api/host-metrics/host-metrics/platform/{id}:
   *   get:
   *     summary: Detect available management tooling on a host
   *     tags:
   *       - Host Metrics
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Platform capabilities (systemd, package manager, certbot, docker).
   */
  app.get(
    "/host-metrics/platform/:id",
    validateHostId,
    managerHandler(deps, "connect", "platform_detect", (client) =>
      detectPlatform(client),
    ),
  );

  registerSimpleReadRoutes(app, deps);
  registerHealthRoutes(app, deps);
  registerLiveRoutes(app, deps);
  registerProcessSignalRoutes(app, deps);
}
