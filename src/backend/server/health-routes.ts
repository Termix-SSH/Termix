import type { Express } from "express";
import { acmeChallengeHandler } from "../tls/acme-challenges.js";
import { securityTxtHandler } from "../http/security-txt.js";

let draining = false;

/** Readiness answers 503 from here on. */
export function startDraining(): void {
  draining = true;
}

export function registerHealthRoutes(app: Express): void {
  /**
   * @openapi
   * /health:
   *   get:
   *     summary: Health check
   *     description: Returns the health status of the server.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: Server is healthy.
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 status:
   *                   type: string
   *                   example: ok
   */
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  /**
   * @openapi
   * /health/live:
   *   get:
   *     summary: Liveness probe
   *     description: Returns 200 while the backend process is alive.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: Process is alive.
   */
  app.get("/health/live", (_req, res) => {
    res.json({ status: "ok" });
  });

  /**
   * @openapi
   * /health/ready:
   *   get:
   *     summary: Readiness probe
   *     description: Returns 200 when accepting traffic and 503 while shutting down.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: Server is ready to accept requests.
   *       503:
   *         description: Server is draining for shutdown.
   */
  app.get("/health/ready", (_req, res) => {
    if (draining) {
      return res.status(503).json({ status: "draining" });
    }
    res.json({ status: "ok" });
  });

  /**
   * @openapi
   * /.well-known/acme-challenge/{token}:
   *   get:
   *     summary: Answer an ACME http-01 challenge
   *     description: Public. Serves the key authorization a plugin published through ctx.system.publishHttpChallenge while it proves control of the domain.
   *     tags:
   *       - General
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The key authorization, as text/plain.
   *       404:
   *         description: No challenge is published for this token.
   */
  app.get("/.well-known/acme-challenge/:token", acmeChallengeHandler);

  /**
   * @openapi
   * /.well-known/security.txt:
   *   get:
   *     summary: Get the security contact file
   *     description: Public. RFC 9116 security.txt that says where to report a security problem in Termix.
   *     tags:
   *       - General
   *     responses:
   *       200:
   *         description: The security.txt file, as text/plain.
   */
  app.get("/.well-known/security.txt", securityTxtHandler);
}
