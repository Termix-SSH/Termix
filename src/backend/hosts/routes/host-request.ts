import type { Request, RequestHandler } from "express";
import multer from "multer";
import { sshLogger } from "../../logging/logger.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";
import {
  credentialStorageAllowed,
  storedSecretFields,
} from "../credential-storage.js";
import {
  protocolPatchHasSecret,
  readProtocolAuthPayload,
} from "../protocol-auth/protocol-auth.js";
import { getErrorMessage } from "../../utils/error-message.js";

/** What every host route file is handed, built once so guards match. */
export interface HostRouteDeps {
  authenticateJWT: RequestHandler;
  requireDataAccess: RequestHandler;
  hostGuards: {
    view: RequestHandler;
    create: RequestHandler;
    edit: RequestHandler;
    delete: RequestHandler;
  };
}

// Only SSH key files go through here.
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024, files: 1 },
});

/** A host body with a password or key, while saving those is turned off. */
export function hostWriteHasSecret(hostData: Record<string, unknown>): boolean {
  if (credentialStorageAllowed()) return false;
  if (storedSecretFields("ssh_data", hostData).length > 0) return true;
  const patch = readProtocolAuthPayload(hostData);
  return !!patch && protocolPatchHasSecret(patch);
}

/**
 * Tells whoever is polling this host that its details changed.
 *
 * An event, so whichever plugin polls the host can listen for it. Fire and
 * forget, so a subscriber that throws cannot fail the host update that
 * caused it.
 */
export function notifyStatsHostUpdated(
  hostId: number,
  userId: string,
  operation: string,
): void {
  try {
    // The user travels with the event: a subscriber re-reading the host needs
    // a data key, and the bus carries no session of its own.
    pluginEvents.emit(TOPICS.hostUpdated, { hostId, userId });
  } catch (err) {
    sshLogger.warn("Failed to publish host update event", {
      operation,
      hostId,
      error: getErrorMessage(err),
    });
  }
}

/** A host body, sent as JSON or as multipart with an SSH key file. */
export function readHostBody(
  req: Request,
  context: { operation: string; hostId?: number; userId: string },
): { hostData: Record<string, unknown> } | { error: string } {
  if (!req.headers["content-type"]?.includes("multipart/form-data")) {
    return { hostData: req.body };
  }
  if (!req.body.data) {
    sshLogger.warn("Missing data field in multipart request", context);
    return { error: "Missing data field" };
  }
  let hostData: Record<string, unknown>;
  try {
    hostData = JSON.parse(req.body.data);
  } catch (err) {
    sshLogger.warn("Invalid JSON data in multipart request", {
      ...context,
      error: err,
    });
    return { error: "Invalid JSON data" };
  }
  if (req.file) {
    hostData.key = req.file.buffer.toString("utf8");
  }
  return { hostData };
}
