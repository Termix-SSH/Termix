import { ElevationError } from "../../../hosts/commands.js";
import type { NextFunction, Request, Response } from "express";
import type { Client } from "ssh2";
import type { PluginHostShareLevel } from "../../../plugins/sdk/backend.js";
import { sendFailure } from "../../shared/responses.js";
import { type FeatureLogger } from "../../shared/logger.js";
import type { ManagerHost, RunOnHost } from "./types.js";
import { getErrorMessage } from "../../../utils/error-message.js";

export class AccessDeniedError extends Error {
  constructor(
    message = "No access to this host",
    readonly code?: string,
  ) {
    super(message);
    this.name = "AccessDeniedError";
  }
}

/** Code for a user who can reach a host but may not change it. */
const HOST_EDIT_REQUIRED = "HOST_EDIT_REQUIRED";

/** Denies a write action to someone with less than edit access. */
export function editAccessDenied(): AccessDeniedError {
  return new AccessDeniedError(
    "You need edit access to this host to change it",
    HOST_EDIT_REQUIRED,
  );
}

export class ManagerInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManagerInputError";
  }
}

/**
 * Wrap a manager handler: parses hostId, runs `fn` on a pooled connection at the
 * given access level, and maps known errors to clean HTTP responses.
 */
export function managerHandler(
  { runOnHost, log }: { runOnHost: RunOnHost; log: FeatureLogger },
  level: PluginHostShareLevel,
  operation: string,
  fn: (client: Client, host: ManagerHost, req: Request) => Promise<unknown>,
) {
  return guardedHandler(log, operation, (hostId, req) =>
    runOnHost(hostId, level, (client, host) => fn(client, host, req)),
  );
}

/** Like managerHandler, but `fn` gets no connection and does its own access check. */
export function guardedHandler(
  log: FeatureLogger,
  operation: string,
  fn: (hostId: number, req: Request) => Promise<unknown>,
) {
  return async (req: Request, res: Response) => {
    const hostId = parseInt(String(req.params.id), 10);
    try {
      return res.json(await fn(hostId, req));
    } catch (error) {
      if (error instanceof ManagerInputError) {
        return res.status(400).json({ error: error.message });
      }
      if (error instanceof AccessDeniedError) {
        return res.status(403).json({
          error: error.message,
          ...(error.code ? { code: error.code } : {}),
        });
      }
      if (error instanceof ElevationError) {
        return res.status(403).json({ error: error.message, code: error.code });
      }
      log.error(`Manager operation failed: ${operation}`, {
        operation,
        hostId,
        error: getErrorMessage(error),
      });
      return sendFailure(res, error, "Operation failed");
    }
  };
}

export function validateHostId(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const id = Number(req.params.id);
  if (!id || !Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: "Invalid host ID" });
  }
  next();
}
