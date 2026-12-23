import type { Response } from "express";
import type { FeatureContext } from "../types.js";

export function fail(
  ctx: FeatureContext,
  res: Response,
  message: string,
  error: unknown,
) {
  ctx.log.error(
    message,
    error instanceof Error ? error : new Error(String(error)),
  );
  res.status(500).json({ error: message });
}
