import type { Response } from "express";
import type { FeatureContext } from "../types.js";

/**
 * A shared host needs "view" to search or follow and "edit" to change things.
 * Quick Connect has no saved host: whoever typed the login owns it.
 */
export async function allowedOnHost(
  ctx: FeatureContext,
  hostId: number | undefined,
  level: "view" | "edit",
  res: Response,
): Promise<boolean> {
  if (!hostId || hostId <= 0) return true;
  if ((await ctx.hosts.checkAccess(hostId, level)).hasAccess) return true;
  res.status(403).json({
    error: "Your access to this host does not allow this",
    code: "access",
  });
  return false;
}
