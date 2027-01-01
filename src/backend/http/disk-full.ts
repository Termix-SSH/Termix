import fs from "fs";
import type { NextFunction, Request, Response } from "express";

const NEARLY_NOTHING = 2 * 1024 ** 2;
const MESSAGE =
  "The disk of the Termix server is full, so nothing can be saved. Free some space on it and try again.";

function diskIsFull(): boolean {
  try {
    const { bavail, bsize } = fs.statfsSync(
      process.env.DATA_DIR || "./db/data",
    );
    return bavail * bsize < NEARLY_NOTHING;
  } catch {
    return false;
  }
}

/**
 * A full disk breaks anything that saves, each with its own "Failed to ..."
 * answer. All of them say the real reason instead.
 */
export function explainFullDisk(
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const failed =
      res.statusCode >= 500 &&
      typeof (body as { error?: unknown } | null)?.error === "string";
    if (!failed || !diskIsFull()) return json(body);
    res.status(507);
    return json({
      ...(body as object),
      error: MESSAGE,
      code: "SERVER_DISK_FULL",
    });
  };
  next();
}
