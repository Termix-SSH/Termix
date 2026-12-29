import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, RequestHandler, Response, Router } from "express";
import { sshLogger } from "../../logging/logger.js";

interface HostNetworkRoutesDeps {
  authenticateJWT: RequestHandler;
  requireViewPermission: RequestHandler;
  requireDataAccess: RequestHandler;
  requireCreatePermission: RequestHandler;
}

export function registerHostNetworkRoutes(
  router: Router,
  {
    authenticateJWT,
    requireViewPermission,
    requireDataAccess,
    requireCreatePermission,
  }: HostNetworkRoutesDeps,
): void {
  /**
   * @openapi
   * /host/db/proxy/test:
   *   post:
   *     summary: Test proxy connectivity
   *     description: Tests connectivity through a proxy configuration to a target host.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               singleProxy:
   *                 type: object
   *                 properties:
   *                   host:
   *                     type: string
   *                   port:
   *                     type: number
   *                   type:
   *                     type: string
   *                   username:
   *                     type: string
   *                   password:
   *                     type: string
   *               proxyChain:
   *                 type: array
   *                 items:
   *                   type: object
   *               testTarget:
   *                 type: object
   *                 properties:
   *                   host:
   *                     type: string
   *                   port:
   *                     type: number
   *     responses:
   *       200:
   *         description: Test result
   *       400:
   *         description: No proxy given
   *       500:
   *         description: Proxy connection failed
   */
  router.post(
    "/db/proxy/test",
    authenticateJWT,
    requireViewPermission,
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        const { singleProxy, proxyChain, testTarget } = req.body;
        if (!singleProxy && !(Array.isArray(proxyChain) && proxyChain.length)) {
          return res
            .status(400)
            .json({ success: false, error: "No proxy configuration provided" });
        }

        const { testProxyConnectivity } =
          await import("../../network/proxy-helper.js");

        const result = await testProxyConnectivity({
          singleProxy,
          proxyChain,
          testTarget,
        });

        res.json(result);
      } catch (error) {
        sshLogger.error("Proxy connectivity test failed", error, {
          operation: "proxy_test",
          userId: (req as AuthenticatedRequest).userId,
        });
        res.status(500).json({
          success: false,
          error: "Proxy test failed",
        });
      }
    },
  );

  const runTest = async (
    req: Request,
    res: Response,
    hostId: number | null,
  ) => {
    const userId = (req as AuthenticatedRequest).userId;
    const input =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};
    if (!userId) return res.status(401).json({ error: "Not signed in" });
    if (hostId === null && (typeof input.ip !== "string" || !input.ip.trim())) {
      return res.status(400).json({ error: "An address is needed" });
    }
    try {
      const { testHostConnection, TestHostNotFoundError } =
        await import("../connect/test-connection.js");
      try {
        return res.json(await testHostConnection(userId, hostId, input));
      } catch (error) {
        if (error instanceof TestHostNotFoundError) {
          return res.status(404).json({ error: "Host not found" });
        }
        throw error;
      }
    } catch (error) {
      sshLogger.error("Host connection test failed", error, {
        operation: "host_test",
        userId,
        hostId: hostId ?? undefined,
      });
      return res.status(500).json({ error: "Connection test failed" });
    }
  };

  /**
   * @openapi
   * /host/db/host/test:
   *   post:
   *     summary: Test a host that is not saved yet
   *     description: Logs in once with the address and login in the body, then hangs up. Nothing is saved and no host key is stored. The answer gives a reason code, never the server's error text.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [ip]
   *             properties:
   *               ip:
   *                 type: string
   *               port:
   *                 type: number
   *               username:
   *                 type: string
   *               authType:
   *                 type: string
   *               password:
   *                 type: string
   *               key:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *               credentialId:
   *                 type: number
   *               jumpHosts:
   *                 type: array
   *                 items:
   *                   type: object
   *     responses:
   *       200:
   *         description: "{ ok: true } or { ok: false, reason } with reason auth, refused, timeout, dns, unreachable, host-key, host-key-type, jump-host or other"
   *       400:
   *         description: No address given
   *       500:
   *         description: The test could not run
   */
  router.post(
    "/db/host/test",
    authenticateJWT,
    requireCreatePermission,
    requireDataAccess,
    (req: Request, res: Response) => runTest(req, res, null),
  );

  /**
   * @openapi
   * /host/db/host/{id}/test:
   *   post:
   *     summary: Test a saved host
   *     description: Logs in once and hangs up. The host's owner may send changed values from the edit form, and missing values keep what is saved. Anyone else tests the host as saved. The answer gives a reason code, never the server's error text.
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
   *     responses:
   *       200:
   *         description: "{ ok: true } or { ok: false, reason }"
   *       400:
   *         description: Bad host id
   *       404:
   *         description: Host not found or no access
   *       500:
   *         description: The test could not run
   */
  router.post(
    "/db/host/:id/test",
    authenticateJWT,
    requireViewPermission,
    requireDataAccess,
    (req: Request, res: Response) => {
      const hostId = Number(req.params.id);
      if (!Number.isInteger(hostId) || hostId <= 0) {
        return res.status(400).json({ error: "Bad host id" });
      }
      return runTest(req, res, hostId);
    },
  );
}
