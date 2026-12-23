import type { Response } from "express";
import type { FeatureContext } from "../types.js";

/** The user this request or action runs as. Core signs them in first. */
export function actor(ctx: Pick<FeatureContext, "currentActor">): string {
  const userId = ctx.currentActor();
  if (!userId) throw new Error("This needs a user");
  return userId;
}

/** The same, for a route that answers 401 itself. */
export function actorOr401(
  ctx: Pick<FeatureContext, "currentActor">,
  res: Response,
): string | null {
  const userId = ctx.currentActor();
  if (!userId) res.status(401).json({ error: "Authentication required" });
  return userId ?? null;
}

/** The host an action runs on. */
export function requireHost(context: { hostId?: number }): number {
  if (context.hostId === undefined) throw new Error("This needs a host");
  return context.hostId;
}

export function logError(
  ctx: Pick<FeatureContext, "log">,
  message: string,
  error: unknown,
  operation: string,
): void {
  ctx.log.error(
    `${message} (${operation})`,
    error instanceof Error ? error : new Error(String(error)),
  );
}
