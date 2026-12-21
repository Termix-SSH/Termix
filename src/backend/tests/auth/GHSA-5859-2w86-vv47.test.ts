/**
 * Path checks match the way Express routes: a path with other letter case
 * meets the same session rules and rate limits as the canonical one.
 */

import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import {
  allowsSetupSession,
  sessionAccessRefusal,
} from "../../auth/session-access.js";
import {
  CORE_RATE_LIMITS,
  rateLimitMiddleware,
  resetRateLimits,
} from "../../utils/rate-limit.js";

beforeEach(() => resetRateLimits());

describe("GHSA-5859-2w86-vv47", () => {
  it("keeps a plugin session off credential routes in any case", () => {
    for (const [path, method] of [
      ["/users/API-Keys", "POST"],
      ["/Users/Change-Password", "POST"],
      ["/USERS/ADMIN/RESET-PASSWORD", "POST"],
    ]) {
      expect(
        sessionAccessRefusal({ pluginSession: true }, path, method)?.code,
      ).toBe("PLUGIN_SESSION_NOT_ALLOWED");
    }
  });

  it("keeps a setup session to the same routes in any case", () => {
    expect(allowsSetupSession("/Users/Me")).toBe(true);
    expect(allowsSetupSession("/USERS/API-KEYS", "POST")).toBe(false);
    expect(
      sessionAccessRefusal(
        { restriction: "second-factor-setup" },
        "/Host/DB/Host",
      )?.status,
    ).toBe(403);
  });

  it.each([
    ["/Users/Login", "/users/login"],
    ["/Users/Initiate-Reset", "/users/initiate-reset"],
    ["/users/TOTP/verify-login", "/users/totp/verify-login"],
  ])("rate limits %s like %s", async (cased, plain) => {
    const app = express();
    app.use(express.json());
    app.use(rateLimitMiddleware(CORE_RATE_LIMITS));
    app.post(plain, (_req, res) => {
      res.json({ ok: true });
    });
    let limited = false;
    for (let i = 0; i < 40 && !limited; i++) {
      const status = (await request(app).post(cased).send({})).status;
      limited = status === 429;
    }
    expect(limited).toBe(true);
  });
});
