import type { Router } from "express";
import { eq } from "drizzle-orm";
import { gateways } from "./tables.js";
import type { FeatureContext } from "../types.js";

const dismissed = "gatewayNoticeDismissed";

export function registerGatewayNotice(ctx: FeatureContext, router: Router) {
  const table = ctx.db.define<{ id: number; userId: string }>(gateways);

  /**
   * @openapi
   * /plugin-api/tunnels/gateways:
   *   get:
   *     tags: [Tunnels]
   *     summary: Return the empty gateway list for older clients
   *     responses:
   *       200:
   *         description: An empty array.
   */
  router.get("/gateways", (_req, res) => res.json([]));

  /**
   * @openapi
   * /plugin-api/tunnels/gateway-notice:
   *   get:
   *     tags: [Tunnels]
   *     summary: Check whether the caller had a gateway and has not dismissed the notice
   *     responses:
   *       200:
   *         description: Whether to show the notice.
   */
  router.get("/gateway-notice", async (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.sendStatus(401);
    if (await ctx.settings.getUser(userId, dismissed))
      return res.json({ show: false });
    const rows = await ctx.db
      .client()
      .select({ id: table.id })
      .from(table)
      .where(eq(table.userId, userId))
      .limit(1);
    res.json({ show: rows.length > 0 });
  });

  /**
   * @openapi
   * /plugin-api/tunnels/gateway-notice:
   *   post:
   *     tags: [Tunnels]
   *     summary: Dismiss the caller's gateway notice
   *     responses:
   *       204:
   *         description: Notice dismissed.
   */
  router.post("/gateway-notice", async (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.sendStatus(401);
    await ctx.settings.setUser(userId, dismissed, true);
    res.sendStatus(204);
  });
}
