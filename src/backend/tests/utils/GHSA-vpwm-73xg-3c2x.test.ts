/**
 * Rate limit rules match a path the way Express routes it, so a differently
 * cased URL reaches the same limit as the canonical one.
 */

import { beforeEach, describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import {
  CORE_RATE_LIMITS,
  rateLimitMiddleware,
  resetRateLimits,
} from "../../utils/rate-limit.js";

function app() {
  const server = express();
  server.use(express.json());
  server.use(rateLimitMiddleware(CORE_RATE_LIMITS));
  server.post("/users/create", (_req, res) => {
    res.json({ ok: true });
  });
  return server;
}

beforeEach(() => resetRateLimits());

describe("GHSA-vpwm-73xg-3c2x", () => {
  it("limits registration however the path is cased", async () => {
    const server = app();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      const path = i % 2 === 0 ? "/Users/Create" : "/USERS/create";
      codes.push((await request(server).post(path).send({})).status);
    }
    expect(codes.slice(0, 10).every((code) => code === 200)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});
