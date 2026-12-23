import type { Request, Response } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import type { Logger } from "../logging/logger.js";

export interface SortPosition {
  id: number;
  sortOrder: number;
}

/** The handler of a "drag to reorder" route: checks every place, then saves. */
export function reorderHandler(
  what: string,
  logger: Pick<Logger, "error">,
  save: (userId: string, positions: SortPosition[]) => Promise<number>,
) {
  return async (req: Request, res: Response) => {
    const positions: unknown = req.body?.positions;
    if (!Array.isArray(positions) || positions.length === 0) {
      return res.status(400).json({ error: "positions array is required" });
    }
    const normalized: SortPosition[] = [];
    for (const entry of positions) {
      if (!Number.isInteger(entry?.id) || !Number.isFinite(entry.sortOrder)) {
        return res.status(400).json({
          error: "Each position requires an integer id and a numeric sortOrder",
        });
      }
      normalized.push({ id: entry.id, sortOrder: entry.sortOrder });
    }
    try {
      const userId = (req as AuthenticatedRequest).userId;
      return res.json({ updated: await save(userId, normalized) });
    } catch (error) {
      logger.error(`Failed to reorder ${what}:`, error);
      return res.status(500).json({ error: `Failed to reorder ${what}` });
    }
  };
}
