/**
 * Reset by email or server log, through the real routes: the code is stored
 * hashed, lives 15 minutes, takes 5 tries, works once, and nothing in the
 * answers tells which names exist.
 */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeUser {
  id: string;
  username: string;
  passwordHash: string;
  email: string | null;
  isExternal?: boolean;
  disabledAt?: string | null;
}

const h = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  users: [] as unknown[],
  logs: [] as Array<[string, Record<string, unknown> | undefined]>,
  audits: [] as Array<Record<string, unknown>>,
  unlocked: true,
  loggedOut: [] as string[],
}));
const users = h.users as FakeUser[];

vi.mock("../../logging/logger.js", () => {
  const write = (text: string, context?: Record<string, unknown>) => {
    h.logs.push([text, context]);
  };
  const log = { info: write, warn: write, error: write, success: write };
  return { authLogger: log, databaseLogger: log, systemLogger: log };
});
vi.mock("../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({ getEncryptionKey: async () => Buffer.alloc(32, 7) }),
  },
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    h.audits.push(entry);
  },
  getRequestMeta: () => ({ ipAddress: "", userAgent: "" }),
}));
vi.mock("../../auth/auth-manager.js", () => ({ AuthManager: class {} }));
vi.mock("../../plugins/activity-provider.js", () => ({ recentActivity: {} }));
vi.mock("../../plugins/events.js", () => ({ pluginEvents: {}, TOPICS: {} }));
vi.mock("../../database/repositories/factory.js", () => {
  const unused = () => ({});
  return {
    getCurrentSettingValue: (key: string) => h.settings.get(key) ?? null,
    createCurrentSettingsRepository: () => ({
      get: async (key: string) => h.settings.get(key) ?? null,
      set: async (key: string, value: string) => {
        h.settings.set(key, value);
      },
      delete: async (key: string) => h.settings.delete(key),
    }),
    createCurrentUserRepository: () => ({
      findByUsername: async (name: string) =>
        users.find((user) => user.username === name) ?? null,
      update: async (id: string, change: Partial<FakeUser>) =>
        Object.assign(
          users.find((user) => user.id === id)!,
          change,
        ),
    }),
    createCurrentCredentialRepository: unused,
    createCurrentHostRepository: unused,
    createCurrentHostSourceRepository: unused,
    createCurrentSshCredentialUsageRepository: unused,
  };
});

const { registerUserPasswordResetRoutes } =
  await import("../../users/routes/user-password-reset-routes.js");
const { serveMail } = await import("../../notify/mail.js");
const { resetRateLimits } = await import("../../http/rate-limit.js");
const { loginRateLimiter } = await import("../../auth/login-rate-limiter.js");
const { verifyPassword } = await import("../../auth/passwords.js");

const router = express.Router();
registerUserPasswordResetRoutes(router, {
  authManager: {
    isUserUnlocked: () => h.unlocked,
    logoutUser: async (id: string) => {
      h.loggedOut.push(id);
    },
  } as never,
});
const app = express().use(express.json()).use("/users", router);

const post = (path: string, body: object) =>
  request(app).post(`/users/${path}`).send(body);

interface Mail {
  to: string[];
  subject: string;
  text: string;
}
let mails: Mail[] = [];
let stopMail: () => void = () => {};
function useMail(send = async (mail: Mail) => void mails.push(mail)) {
  stopMail = serveMail({ ready: async () => true, send });
}
const codeIn = (text: string) => /\b\d{6}\b/.exec(text)![0];
/** Any code that is not the right one. */
const wrong = (code: string) => (code === "999999" ? "999998" : "999999");

async function mailedCode(username = "alice"): Promise<string> {
  const before = mails.length;
  await post("initiate-reset", { username });
  await vi.waitFor(() => expect(mails.length).toBe(before + 1));
  return codeIn(mails[before].text);
}

beforeEach(() => {
  vi.useRealTimers();
  h.settings.clear();
  h.logs = [];
  h.audits = [];
  h.loggedOut = [];
  h.unlocked = true;
  mails = [];
  resetRateLimits();
  for (const name of ["alice", "nobody"])
    loginRateLimiter.resetResetCodeAttempts(name);
  users.length = 0;
  users.push(
    { id: "u1", username: "alice", passwordHash: "x", email: "a@test.lan" },
    { id: "u2", username: "no-mail", passwordHash: "x", email: null },
    {
      id: "u3",
      username: "sso",
      passwordHash: "",
      email: "s@test.lan",
      isExternal: true,
    },
    {
      id: "u4",
      username: "off",
      passwordHash: "x",
      email: "o@test.lan",
      disabledAt: "2026-01-01",
    },
  );
});
afterEach(() => stopMail());

describe("where the code goes", () => {
  it("emails it to the account's address and keeps it out of the log", async () => {
    useMail();
    const code = await mailedCode();
    expect(mails[0].to).toEqual(["a@test.lan"]);
    expect(JSON.stringify(h.logs)).not.toContain(code);
    expect([...h.settings.values()].join()).not.toContain(code);
  });

  it("goes to the console log without SMTP, as before", async () => {
    const res = await post("initiate-reset", { username: "alice" });
    expect(res.body).toMatchObject({ byEmail: false });
    await vi.waitFor(() => expect(h.logs).toHaveLength(1));
    expect(h.logs[0][0]).toMatch(/\d{6}/);
    expect(h.logs[0][1]).toEqual({ private: true });
  });

  it("goes to the log for an account without an address", async () => {
    useMail();
    await post("initiate-reset", { username: "no-mail" });
    await vi.waitFor(() => expect(h.logs).toHaveLength(1));
    expect(h.logs[0][1]).toEqual({ private: true });
    expect(mails).toEqual([]);
  });

  it("goes to the log when the mail server refuses", async () => {
    useMail(async () => {
      throw new Error("connection refused");
    });
    const res = await post("initiate-reset", { username: "alice" });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(h.logs).toHaveLength(2));
    expect(h.logs[1][0]).toMatch(/\d{6}/);
    expect(h.logs[1][1]).toEqual({ private: true });
  });
});

describe("what the answers tell", () => {
  it("is the same for every name", async () => {
    useMail();
    const bodies = [];
    for (const username of ["alice", "no-mail", "sso", "off", "nobody"]) {
      const res = await post("initiate-reset", { username });
      bodies.push([res.status, res.body]);
    }
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Single sign-on and disabled accounts get nothing.
    expect(mails.map((mail) => mail.to[0])).toEqual(["a@test.lan"]);
  });

  it("is the same for a wrong code, no code and no user", async () => {
    useMail();
    const code = await mailedCode();
    const answers = [];
    for (const [username, resetCode] of [
      ["alice", wrong(code)],
      ["no-mail", "123456"],
      ["nobody", "123456"],
    ]) {
      const res = await post("verify-reset-code", { username, resetCode });
      answers.push([res.status, res.body]);
    }
    expect(answers[0][0]).toBe(400);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
  });

  it("is the same for a bad token whoever it names", async () => {
    const answers = [];
    for (const username of ["alice", "nobody"]) {
      const res = await post("complete-reset", {
        username,
        tempToken: "guess",
        newPassword: "a-new-password",
      });
      answers.push([res.status, res.body]);
    }
    expect(answers[0][0]).toBe(400);
    expect(answers[1]).toEqual(answers[0]);
  });
});

describe("using the code", () => {
  it("sets the password once and signs every device out", async () => {
    useMail();
    const resetCode = await mailedCode();
    const verified = await post("verify-reset-code", {
      username: "alice",
      resetCode,
    });
    expect(verified.body).toMatchObject({ deletesData: false });
    const { tempToken } = verified.body;
    expect([...h.settings.values()].join()).not.toContain(tempToken);

    // The code is used up.
    const again = await post("verify-reset-code", {
      username: "alice",
      resetCode,
    });
    expect(again.status).toBe(400);

    const body = {
      username: "alice",
      tempToken,
      newPassword: "a-new-password",
    };
    const short = await post("complete-reset", { ...body, newPassword: "abc" });
    expect(short.body).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
    const other = await post("complete-reset", {
      ...body,
      username: "no-mail",
    });
    expect(other.status).toBe(400);

    const done = await post("complete-reset", body);
    expect(done.body).toMatchObject({ dataWiped: false });
    expect(await verifyPassword("a-new-password", users[0].passwordHash)).toBe(
      true,
    );
    expect(h.loggedOut).toEqual(["u1"]);
    expect(h.audits).toEqual([
      expect.objectContaining({ action: "reset_password", userId: "u1" }),
    ]);
    expect((await post("complete-reset", body)).status).toBe(400);
    expect(h.settings.size).toBe(0);
  });

  it("says so first when the reset has to delete the saved data", async () => {
    useMail();
    h.unlocked = false;
    const resetCode = await mailedCode();
    const verified = await post("verify-reset-code", {
      username: "alice",
      resetCode,
    });
    expect(verified.body).toMatchObject({ deletesData: true });
    const res = await post("complete-reset", {
      username: "alice",
      tempToken: verified.body.tempToken,
      newPassword: "a-new-password",
    });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: "DATA_WIPE_REQUIRED" });
    expect(users[0].passwordHash).toBe("x");
  });

  it("burns a code after 5 tries, even from many addresses", async () => {
    useMail();
    const code = await mailedCode();
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.resetResetCodeAttempts("alice");
      const res = await post("verify-reset-code", {
        username: "alice",
        resetCode: wrong(code),
      });
      expect(res.status).toBe(400);
    }
    loginRateLimiter.resetResetCodeAttempts("alice");
    const res = await post("verify-reset-code", {
      username: "alice",
      resetCode: code,
    });
    expect(res.status).toBe(400);
    expect(h.settings.size).toBe(0);
  });

  it("locks a name after 5 quick tries, known or not", async () => {
    for (const username of ["alice", "nobody"]) {
      let last = 0;
      for (let i = 0; i < 6; i++) {
        const res = await post("verify-reset-code", {
          username,
          resetCode: "123456",
        });
        last = res.status;
      }
      expect(last).toBe(429);
    }
  });

  it("stops after 15 minutes", async () => {
    useMail();
    const resetCode = await mailedCode();
    const key = "reset_code_u1";
    const row = JSON.parse(h.settings.get(key)!);
    expect(row.expiresAt - Date.now()).toBeLessThanOrEqual(15 * 60 * 1000);
    h.settings.set(key, JSON.stringify({ ...row, expiresAt: Date.now() - 1 }));
    const res = await post("verify-reset-code", {
      username: "alice",
      resetCode,
    });
    expect(res.status).toBe(400);
    expect(h.settings.has(key)).toBe(false);
  });

  it("replaces an older code, and reads a 26.12 row as no code", async () => {
    useMail();
    const first = await mailedCode();
    let second = await mailedCode();
    while (second === first) second = await mailedCode();
    const old = await post("verify-reset-code", {
      username: "alice",
      resetCode: first,
    });
    expect(old.status).toBe(400);

    h.settings.set(
      "reset_code_u1",
      JSON.stringify({ code: "123456", expiresAt: "2099-01-01T00:00:00Z" }),
    );
    const legacy = await post("verify-reset-code", {
      username: "alice",
      resetCode: "123456",
    });
    expect(legacy.status).toBe(400);
  });

  it("sends 10 codes a day at most, and does not say when it stops", async () => {
    useMail();
    let last;
    for (let i = 0; i < 12; i++)
      last = await post("initiate-reset", { username: "alice" });
    expect(last!.body).toMatchObject({ byEmail: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mails).toHaveLength(10);
  });
});

it("refuses every step while resets are turned off", async () => {
  h.settings.set("allow_password_reset", "false");
  for (const path of ["initiate-reset", "verify-reset-code", "complete-reset"])
    expect((await post(path, { username: "alice" })).status).toBe(403);
});
