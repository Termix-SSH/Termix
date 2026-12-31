/**
 * Rules for new passwords: the length an admin picked, and the optional
 * haveibeenpwned check that sends 5 characters of a hash and never blocks
 * anyone when the service is down.
 */
import crypto from "node:crypto";
import express, { type RequestHandler } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  admin: true,
  fetch: vi.fn(),
  audited: [] as unknown[][],
}));

vi.mock("../../network/proxy-agent.js", () => ({ fetchWithProxy: h.fetch }));
vi.mock("../../logging/logger.js", () => ({
  authLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../audit/audit-logger.js", () => ({
  auditSettingChange: async (_req: unknown, ...rest: unknown[]) => {
    h.audited.push(rest);
  },
}));
vi.mock("../../users/current-user.js", () => ({
  requireCurrentAdmin: async () => (h.admin ? { id: "u1" } : null),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: (key: string) => h.settings.get(key) ?? null,
  createCurrentSettingsRepository: () => ({
    set: async (key: string, value: string) => {
      h.settings.set(key, value);
    },
  }),
}));

const { checkNewPassword, getPasswordRules } =
  await import("../../users/password-rules.js");
const { registerPasswordRulesRoutes } =
  await import("../../users/routes/password-rules-routes.js");

const PASSWORD = "correct horse battery";
const SHA1 = crypto
  .createHash("sha1")
  .update(PASSWORD)
  .digest("hex")
  .toUpperCase();

const authenticate: RequestHandler = (_req, _res, next) => next();
const router = express.Router();
registerPasswordRulesRoutes(router, authenticate);
const app = express().use(express.json()).use("/users", router);

beforeEach(() => {
  h.settings.clear();
  h.admin = true;
  h.audited = [];
  h.fetch.mockReset();
});

describe("the length of a new password", () => {
  it("is 8 at least, and follows the setting", async () => {
    expect(await checkNewPassword("1234567")).toMatchObject({
      code: "PASSWORD_TOO_SHORT",
      minLength: 8,
    });
    expect(await checkNewPassword("12345678")).toBeNull();
    h.settings.set("password_min_length", "12");
    expect(await checkNewPassword("12345678901")).toMatchObject({
      minLength: 12,
    });
    expect(await checkNewPassword("123456789012")).toBeNull();
  });

  it("ignores a broken or too low stored value", () => {
    for (const value of ["", "abc", "3", "400", "8.5"]) {
      h.settings.set("password_min_length", value);
      expect(getPasswordRules().minLength).toBe(8);
    }
  });

  it("has an upper end, so nobody hashes a novel", async () => {
    expect(await checkNewPassword("x".repeat(1025))).toMatchObject({
      code: "PASSWORD_TOO_LONG",
    });
  });
});

describe("the breached password check", () => {
  it("stays off until an admin turns it on", async () => {
    expect(await checkNewPassword(PASSWORD)).toBeNull();
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it("sends 5 characters of the hash and nothing else", async () => {
    h.settings.set("password_breach_check", "true");
    h.fetch.mockResolvedValue(new Response(`${SHA1.slice(5)}:42\r\n`));
    expect(await checkNewPassword(PASSWORD)).toMatchObject({
      code: "PASSWORD_BREACHED",
    });
    const [url, init] = h.fetch.mock.calls[0];
    expect(url).toBe(
      `https://api.pwnedpasswords.com/range/${SHA1.slice(0, 5)}`,
    );
    expect(init.headers["Add-Padding"]).toBe("true");
    expect(init.body).toBeUndefined();
    expect(JSON.stringify(h.fetch.mock.calls)).not.toContain(SHA1.slice(5));
  });

  it("does not count padding lines or other hashes", async () => {
    h.settings.set("password_breach_check", "true");
    h.fetch.mockResolvedValue(
      new Response(`${SHA1.slice(5)}:0\r\n${"A".repeat(35)}:7`),
    );
    expect(await checkNewPassword(PASSWORD)).toBeNull();
  });

  it.each([
    ["is down", () => Promise.reject(new Error("ENOTFOUND"))],
    ["errors", () => Promise.resolve(new Response("", { status: 503 }))],
  ])("allows the password when the service %s", async (_name, answer) => {
    h.settings.set("password_breach_check", "true");
    h.fetch.mockImplementation(answer);
    expect(await checkNewPassword(PASSWORD)).toBeNull();
  });
});

describe("/users/password-rules", () => {
  it("tells anyone the rules", async () => {
    const res = await request(app).get("/users/password-rules");
    expect(res.body).toEqual({ minLength: 8, checkBreached: false });
  });

  it("saves what an admin sends and writes it to the audit log", async () => {
    const res = await request(app)
      .patch("/users/password-rules")
      .send({ minLength: 14, checkBreached: true });
    expect(res.body).toEqual({ minLength: 14, checkBreached: true });
    expect(h.audited).toEqual([
      ["password_min_length", "14"],
      ["password_breach_check", "true"],
    ]);
    const one = await request(app)
      .patch("/users/password-rules")
      .send({ checkBreached: false });
    expect(one.body).toEqual({ minLength: 14, checkBreached: false });
  });

  it.each([
    { minLength: 7 },
    { minLength: 65 },
    { minLength: "12" },
    { checkBreached: "yes" },
  ])("refuses %j", async (body) => {
    const res = await request(app).patch("/users/password-rules").send(body);
    expect(res.status).toBe(400);
    expect(h.settings.size).toBe(0);
  });

  it("refuses people who are not admins", async () => {
    h.admin = false;
    const res = await request(app)
      .patch("/users/password-rules")
      .send({ minLength: 10 });
    expect(res.status).toBe(403);
    expect(h.settings.size).toBe(0);
  });
});
