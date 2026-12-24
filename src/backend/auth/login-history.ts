import type { Request } from "express";
import { authLogger } from "../logging/logger.js";
import { getClientIp } from "../http/request-origin.js";
import { createCurrentLoginHistoryRepository } from "../database/repositories/factory.js";
import { parseUserAgent } from "./user-agent-parser.js";

interface LoginAttempt {
  methodId: string;
  success: boolean;
  /** Why it failed: wrong_password, wrong_code or a login error code. */
  reason?: string;
}

/** Notes one sign in or failed try on an account. Never fails the login. */
export async function recordLogin(
  req: Pick<Request, "ip" | "socket" | "headers">,
  userId: string,
  attempt: LoginAttempt,
): Promise<void> {
  try {
    await createCurrentLoginHistoryRepository().add({
      userId,
      createdAt: new Date().toISOString(),
      success: attempt.success,
      method: attempt.methodId.slice(0, 64),
      ipAddress: getClientIp(req as Request).slice(0, 64),
      device: parseUserAgent(req as Request).deviceInfo.slice(0, 200),
      reason: attempt.reason?.slice(0, 64) ?? null,
    });
  } catch (error) {
    authLogger.warn("Failed to write the login history", {
      operation: "login_history_write",
      userId,
      error,
    });
  }
}

export async function listLoginHistory(userId: string) {
  const rows = await createCurrentLoginHistoryRepository().listByUserId(userId);
  return rows.map(({ userId: _userId, ...entry }) => entry);
}
