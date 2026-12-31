import type { Router } from "express";
import type { LoginRules } from "./policy.js";

export function registerRoutes(
  router: Router,
  rules: () => Promise<Pick<
    LoginRules,
    "idleTimeoutMinutes" | "connectFactor" | "newDeviceNotice"
  > | null>,
): void {
  /**
   * @openapi
   * /plugin-api/login-security/policy:
   *   get:
   *     summary: Login rules the app follows
   *     description: The idle timeout in minutes, 0 when off, so the app can sign out after a time without activity, connectFactor (off, marked or all), so the host form knows when to offer the per host mark, and newDeviceNotice, so people can turn the alert off for themselves.
   *     tags:
   *       - Login Security
   *     responses:
   *       200:
   *         description: The rules.
   */
  router.get("/policy", async (_req, res) => {
    const current = await rules();
    res.json({
      idleTimeoutMinutes: current?.idleTimeoutMinutes ?? 0,
      connectFactor: current?.connectFactor ?? "off",
      newDeviceNotice: current?.newDeviceNotice ?? false,
    });
  });

  /**
   * @openapi
   * /plugin-api/login-security/activity:
   *   post:
   *     summary: Mark the session as active
   *     description: Sent while someone works in a terminal or another view that makes no other requests, so the server does not end the session as idle.
   *     tags:
   *       - Login Security
   *     responses:
   *       204:
   *         description: Recorded.
   */
  router.post("/activity", (_req, res) => {
    res.status(204).end();
  });
}
