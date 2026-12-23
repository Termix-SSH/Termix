import type { Response } from "express";
import { type GuacamoleTokenService } from "./token-service.js";
import type { GuacdOptions } from "./guacd-config.js";
import type { RemoteSessions } from "./sessions.js";

import { type RemoteProtocol } from "./host-settings.js";
import { type RemoteDesktopLogger } from "./log.js";
import { type BuiltinEngine, type EngineMode } from "./engine/index.js";
import { readGuacdHost } from "./guacd-host.js";
import type { FeatureContext } from "../types.js";

export interface RouteDeps {
  ctx: FeatureContext;
  log: RemoteDesktopLogger;
  tokens: GuacamoleTokenService;
  sessions: RemoteSessions;
  guacd: () => GuacdOptions;
  /** Whether an admin pointed Termix at a guacd (setting or GUACD_* env). */
  guacdConfigured?: () => boolean;
  enabled: () => Promise<boolean>;
  /** Where Termix reads what an external guacd records. */
  recordingsDir: string;
  engineMode: () => EngineMode;
  /** Starts and stops recording a running built-in engine session. */
  recordingControl?: Pick<BuiltinEngine, "recordingState" | "setRecording">;
}

/** Whether a host's sessions run on guacd rather than the built-in engine. */
export function hostUsesGuacd(
  mode: EngineMode,
  overrides: { guacdHost?: string; guacdPort?: number },
): boolean {
  return mode === "guacd" || !!overrides.guacdHost || !!overrides.guacdPort;
}

export function actor(ctx: FeatureContext, res: Response): string | null {
  const userId = ctx.currentActor();
  if (!userId) res.status(401).json({ error: "Authentication required" });
  return userId ?? null;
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

/** A host's admin-set guacd address, as token settings. */
export async function guacdOverridesFor(
  ctx: FeatureContext,
  hostId: number,
  guacamoleConfig: Record<string, unknown>,
): Promise<{ guacdHost?: string; guacdPort?: number }> {
  const address = await readGuacdHost(ctx, hostId, guacamoleConfig);
  return {
    ...(address?.hostname ? { guacdHost: address.hostname } : {}),
    ...(address?.port ? { guacdPort: address.port } : {}),
  };
}
