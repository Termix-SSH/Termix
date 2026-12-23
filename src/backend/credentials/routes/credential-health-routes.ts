import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, Response, Router } from "express";
import { authLogger } from "../../logging/logger.js";
import { hit } from "../../http/rate-limit.js";
import { findUsableCredential } from "../../hosts/usable-credential.js";
import { credentialHealthFor } from "../credential-health.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";

const TEST_LIMIT = { max: 10, windowMs: 60_000 };

export function registerCredentialHealthRoutes(router: Router) {
  /**
   * @openapi
   * /credentials/health:
   *   get:
   *     summary: Weak keys and reused passwords
   *     description: What is wrong with the signed in user's own credentials, keyed by credential id. Warnings are dsa, weak-rsa, sha1-cert and reused. Only that user's hosts and credentials are compared, and no password or hash is returned or stored.
   *     tags:
   *       - Credentials
   *     responses:
   *       200:
   *         description: Warnings by credential id. Credentials with none are left out.
   *       500:
   *         description: The check failed.
   */
  router.get(
    "/health",
    authenticateJWT,
    permissionManager.requirePermission("credentials.view"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        res.json(
          await credentialHealthFor((req as AuthenticatedRequest).userId!),
        );
      } catch (error) {
        authLogger.error("Failed to check credentials", error);
        res.status(500).json({ error: "Could not check the credentials" });
      }
    },
  );

  /**
   * @openapi
   * /credentials/{id}/test/{hostId}:
   *   post:
   *     summary: Test a saved credential against a host
   *     description: Logs in to one of the caller's own hosts once with this credential in place of the host's saved login, then hangs up. The host's address, jump hosts, proxy and saved host key apply. The host's settings are not changed. Limited to 10 tests a minute.
   *     tags:
   *       - Credentials
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: "{ ok: true } or { ok: false, reason } with the reasons of the host test"
   *       404:
   *         description: Credential not found, or the host is not the caller's own.
   *       429:
   *         description: Too many tests.
   *       500:
   *         description: The test failed to run.
   */
  router.post(
    "/:id/test/:hostId",
    authenticateJWT,
    permissionManager.requirePermission("credentials.view"),
    permissionManager.requirePermission("hosts.view"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId!;
      const credentialId = Number(req.params.id);
      const hostId = Number(req.params.hostId);
      if (!(credentialId > 0 && hostId > 0)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      const retryAfter = hit(`credential-test:${userId}`, TEST_LIMIT);
      if (retryAfter) {
        res.setHeader("Retry-After", String(retryAfter));
        return res.status(429).json({
          error: "Too many requests. Try again later.",
          code: "RATE_LIMITED",
          retryAfter,
        });
      }
      try {
        const credential = await findUsableCredential(credentialId, userId);
        if (!credential) {
          return res.status(404).json({ error: "Credential not found" });
        }
        const { testSavedLoginOnHost, TestHostNotFoundError } =
          await import("../../hosts/connect/test-connection.js");
        try {
          res.json(
            await testSavedLoginOnHost(userId, hostId, {
              id: credentialId,
              username: credential.username,
            }),
          );
        } catch (error) {
          if (error instanceof TestHostNotFoundError) {
            return res.status(404).json({ error: "Host not found" });
          }
          throw error;
        }
      } catch (error) {
        authLogger.error("Failed to test a credential", error);
        res.status(500).json({ error: "Connection test failed" });
      }
    },
  );
}
