import type { Response } from "express";
import { type GuacamoleTokenService } from "./token-service.js";
import type { RemoteSessions } from "./sessions.js";

import { type RemoteProtocol } from "./host-settings.js";
import { type FeatureLogger } from "../shared/logger.js";
import { type BuiltinEngine } from "./engine/index.js";
import type { FeatureContext } from "../types.js";

export interface RouteDeps {
  ctx: FeatureContext;
  log: FeatureLogger;
  tokens: GuacamoleTokenService;
  sessions: RemoteSessions;
  enabled: () => Promise<boolean>;
  /** Starts and stops recording a running session. */
  recordingControl?: Pick<BuiltinEngine, "recordingState" | "setRecording">;
}

/**
 * The 403 body for a connect policy refusal (Termix 26.11.1+), so the client
 * can offer the access request tab. Null for any other error.
 */
function accessRefusal(error: unknown): Record<string, unknown> | null {
  const failure = error as {
    code?: unknown;
    message?: unknown;
    toJSON?: () => Record<string, unknown>;
  } | null;
  if (
    failure?.code !== "access-required" &&
    failure?.code !== "access-denied"
  ) {
    return null;
  }
  if (typeof failure.toJSON === "function") return failure.toJSON();
  return { error: String(failure.message ?? ""), code: failure.code };
}

export async function resolveTarget(
  ctx: FeatureContext,
  res: Response,
  hostId: number,
  protocol: RemoteProtocol | "moonlight",
) {
  try {
    const target = await ctx.credentials.resolveHostProtocol(hostId, protocol);
    if (!target) res.status(404).json({ error: "Host not found" });
    return target;
  } catch (error) {
    const refusal = accessRefusal(error);
    if (!refusal) throw error;
    res.status(403).json(refusal);
    return null;
  }
}
