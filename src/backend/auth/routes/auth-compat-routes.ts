/**
 * The 2.8 URL that starts a single sign-on login. Every phone app up to 2.2
 * calls /users/oidc/authorize, so it stays until the phone app uses
 * /users/auth/{method}/start and the oldest one served has that. Old identity
 * provider callbacks are redirected by the sso manifest (legacyRedirects).
 */

import type { Router } from "express";
import { startRedirectLogin } from "./auth-routes.js";

export function registerAuthCompatRoutes(router: Router): void {
  /**
   * @openapi
   * /users/{method}/authorize:
   *   get:
   *     summary: Start a redirect login (2.8 route)
   *     description: Kept for the phone app, which calls /users/oidc/authorize. Same as /users/auth/{method}/start, with the provider in providerId.
   *     tags:
   *       - Auth
   *     parameters:
   *       - in: path
   *         name: method
   *         required: true
   *         schema:
   *           type: string
   *       - in: query
   *         name: providerId
   *         schema:
   *           type: string
   *       - in: query
   *         name: rememberMe
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: The authorization URL in auth_url.
   *       404:
   *         description: That login method is not available.
   */
  router.get("/:method/authorize", (req, res) =>
    startRedirectLogin(
      req,
      res,
      String(req.params.method),
      typeof req.query.providerId === "string" && req.query.providerId
        ? req.query.providerId
        : null,
    ),
  );
}
