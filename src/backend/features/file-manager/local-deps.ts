import type { Request, Response } from "express";
import type { FeatureContext } from "../types.js";

export type LocalWork = (
  req: Request,
  userId: string,
  res: Response,
) => Promise<object | void>;

/** What the parts of the desktop side share. */
export interface LocalDeps {
  ctx: FeatureContext;
  /** A route that answers success, or the error in the same shape. */
  handle: (work: LocalWork) => (req: Request, res: Response) => Promise<void>;
  /** Sends an event to this person's open windows. */
  emit: (userId: string, payload: Record<string, unknown>) => void;
}
