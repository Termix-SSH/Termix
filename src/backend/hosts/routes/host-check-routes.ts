/** Check connection: why a saved host does not connect, without signing in to it. */

import type { Request, RequestHandler, Response, Router } from "express";
import type { CheckPart } from "../../../types/host-check.js";
import type { AuthenticatedRequest } from "../../auth/auth-request.js";
import { hit, sendRateLimited } from "../../http/rate-limit.js";
import { sshLogger } from "../../logging/logger.js";
import { keyGrantAllowsHost } from "../../operations/key-scopes.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { planCheck } from "../check/plan.js";
import { readCheck, startCheck, stopCheck } from "../check/runs.js";
import { assertConnectAllowed, ConnectPolicyError } from "../connect-policy.js";

const CHECKS = { max: 30, windowMs: 10 * 60 * 1000 };
const PARTS: CheckPart[] = ["base", "through", "path"];

interface HostCheckRoutesDeps {
  authenticateJWT: RequestHandler;
  requireViewPermission: RequestHandler;
  requireDataAccess: RequestHandler;
}

export function registerHostCheckRoutes(
  router: Router,
  deps: HostCheckRoutesDeps,
): void {
  const route = (
    handle: (
      req: Request,
      res: Response,
      userId: string,
      hostId: number,
    ) => Promise<unknown> | void,
  ): RequestHandler[] => [
    deps.authenticateJWT,
    deps.requireViewPermission,
    deps.requireDataAccess,
    async (req, res) => {
      const { userId, apiKeyGrant } = req as AuthenticatedRequest;
      const hostId = Number(req.params.id);
      try {
        const access =
          userId && Number.isInteger(hostId) && hostId > 0
            ? await PermissionManager.getInstance().canAccessHost(
                userId,
                hostId,
                "connect",
              )
            : null;
        if (!access?.hasAccess || !keyGrantAllowsHost(apiKeyGrant, hostId)) {
          return void res.status(404).json({ error: "Host not found" });
        }
        await handle(req, res, userId!, hostId);
      } catch (error) {
        if (error instanceof ConnectPolicyError) {
          return void res.status(403).json(error.toJSON());
        }
        sshLogger.error("Connection check route failed", error, {
          operation: "host_check_route",
          userId,
          hostId,
        });
        res.status(500).json({ error: "The check could not run" });
      }
    },
  ];

  const runId = (req: Request) => String(req.query.run ?? "");

  /**
   * @openapi
   * /host/db/host/{id}/check:
   *   post:
   *     summary: Check why a saved host does not connect
   *     description: Looks up the name, opens the host's own ports three times, reads what answers, and pings it, from the server. Nothing is ever signed in to on the host itself. Starting one ends the caller's last one. Read it with GET at least every 10 seconds or it stops. Someone who may connect but not view the host gets no names, addresses, banners or hops.
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               part:
   *                 type: string
   *                 enum: [base, through, path]
   *                 description: base is the check itself. through signs in to the host's jump hosts and checks its ports from there. path lists the stops on the way.
   *     responses:
   *       202:
   *         description: The check started, with its id.
   *       400:
   *         description: Unknown part.
   *       403:
   *         description: A connect policy refused, or the path is not for this person to see.
   *       404:
   *         description: Host not found or no access.
   *       429:
   *         description: Too many checks, try again later.
   */
  router.post(
    "/db/host/:id/check",
    ...route(async (req, res, userId, hostId) => {
      const part = (req.body as { part?: unknown } | undefined)?.part ?? "base";
      if (!PARTS.includes(part as CheckPart)) {
        return res.status(400).json({ error: "Unknown part" });
      }
      const wait = hit(`host-check:${userId}`, CHECKS);
      if (wait) return sendRateLimited(res, wait);
      const plan = await planCheck(userId, hostId);
      if (!plan) return res.status(404).json({ error: "Host not found" });
      await assertConnectAllowed({
        userId,
        hostId,
        protocol: plan.protocol,
        purpose: "check",
        profile: "background",
        interactive: true,
        origin: "core",
      });
      if (part === "path" && !plan.direct[0]?.visible) {
        return res.status(403).json({ error: "You may not see the path" });
      }
      res.status(202).json(startCheck(userId, hostId, part as CheckPart, plan));
    }),
  );

  /**
   * @openapi
   * /host/db/host/{id}/check:
   *   get:
   *     summary: Read your running connection check
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: run
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The results so far, and the likely cause once it is done.
   *       404:
   *         description: No access to the host.
   *       410:
   *         description: No such check, or it is over.
   */
  router.get(
    "/db/host/:id/check",
    ...route((req, res, userId, hostId) => {
      const run = readCheck(userId, hostId, runId(req));
      if (run) res.json(run);
      else res.status(410).json({ error: "The check is over" });
    }),
  );

  /**
   * @openapi
   * /host/db/host/{id}/check:
   *   delete:
   *     summary: Stop your running connection check
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: run
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Whether a check was stopped.
   *       404:
   *         description: Host not found or no access.
   */
  router.delete(
    "/db/host/:id/check",
    ...route((req, res, userId, hostId) => {
      res.json({ stopped: stopCheck(userId, hostId, runId(req)) });
    }),
  );
}
