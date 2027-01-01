/** GHSA-qh77-wq64-7hqj. Runs against a real SQLite database. */

import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import request from "supertest";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DatabaseContext } from "../../../database/repositories/database-context.js";

const state = vi.hoisted(() => ({
  ctx: null as null | { drizzle: unknown },
}));

const OWNER = "owner-1";
const USER = "user-1";
const pass = (_req: Request, _res: Response, next: NextFunction) => next();

vi.mock("../../../database/db/connection.js", () => ({
  getDb: () => state.ctx!.drizzle,
  getSqlite: () => null,
}));
vi.mock("../../../database/database-save-trigger.js", () => ({
  DatabaseSaveTrigger: {
    triggerSave: vi.fn(),
    forceSave: vi.fn(async () => {}),
    batched: <T>(work: T) => work,
  },
}));
vi.mock("../../../crypto/system-crypto.js", () => ({
  SystemCrypto: {
    getInstance: () => ({
      getEncryptionKey: async () => Buffer.alloc(32, 7),
      getJWTSecret: async () => "secret",
    }),
  },
}));
vi.mock("../../../crypto/data-crypto.js", () => ({
  DataCrypto: {
    getUserDataKey: () => Buffer.alloc(32, 3),
    validateUserAccess: () => Buffer.alloc(32, 3),
    encryptRecord: (_table: string, record: unknown) => record,
    decryptRecord: (_table: string, record: unknown) => record,
    decryptRecords: (_table: string, records: unknown) => records,
  },
}));
vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (req: Request, _res: Response, next: NextFunction) => {
          (req as Request & { userId: string }).userId = USER;
          next();
        },
      createDataAccessMiddleware: () => pass,
      createAdminMiddleware: () => pass,
    }),
  },
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      requirePermission: () => pass,
      canAccessHost: async () => ({ hasAccess: true, isOwner: false }),
      hasPermission: async () => true,
      isAdmin: async () => false,
      getUserPermissions: async () => [],
    }),
  },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async () => {},
  getAuditUsername: async () => USER,
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));

const { TestSqliteDatabase } =
  await import("../../database/repositories/test-support.js");
const { hosts } = await import("../../../database/db/schema.js");
const { default: hostRouter } = await import("../../../hosts/routes/host.js");
const { manifest } = await import("../../../features/ssh-terminal/manifest.js");

const app = express();
app.use(express.json());
app.use("/host", hostRouter);

let db: InstanceType<typeof TestSqliteDatabase>;
let ctx: DatabaseContext;
let hostId: number;

beforeEach(async () => {
  db = new TestSqliteDatabase("sqlite");
  ctx = await db.connect();
  state.ctx = ctx;
  for (const id of [OWNER, USER]) {
    await ctx.drizzle.run(
      sql`INSERT INTO users (id, username, password_hash, is_admin) VALUES (${id}, ${id}, '', 0)`,
    );
  }
  const [row] = await ctx.drizzle
    .insert(hosts)
    .values({
      userId: OWNER,
      name: "web",
      ip: "10.0.0.5",
      port: 22,
      username: "root",
      authType: "password",
      password: "owner-only",
    })
    .returning({ id: hosts.id });
  hostId = row.id;
});

afterEach(async () => {
  await db.close();
});

const edit = (body: Record<string, unknown>) =>
  request(app)
    .put(`/host/db/host/${hostId}`)
    .send({
      name: "web",
      ip: "10.0.0.5",
      port: 22,
      username: "root",
      ...body,
    });

const stored = async () =>
  (await ctx.drizzle.select().from(hosts).where(eq(hosts.id, hostId)))[0];

describe("GHSA-qh77-wq64-7hqj shared host address", () => {
  it.each([
    ["address", { ip: "192.0.2.9" }],
    ["port", { port: 2222 }],
    ["SSH port", { sshPort: 2222, port: 2222 }],
    ["jump host list", { jumpHosts: [{ hostId: 5 }] }],
    ["proxy", { useSocks5: true, socks5Host: "192.0.2.9", socks5Port: 1080 }],
    [
      "proxy chain",
      {
        useSocks5: true,
        socks5ProxyChain: [{ host: "192.0.2.9", port: 1080, type: 5 }],
      },
    ],
  ])("refuses another %s from a shared editor", async (_name, body) => {
    const before = await stored();
    const res = await edit(body);
    expect([res.status, res.body.error]).toEqual([
      403,
      "Only the owner can change where a shared host connects",
    ]);
    expect(await stored()).toEqual(before);
  });

  it("still saves an edit that keeps the address", async () => {
    const res = await edit({
      name: "web 2",
      sshPort: 22,
      jumpHosts: [],
      useSocks5: false,
      socks5Port: 1080,
    });
    expect(res.status).toBe(200);
    expect((await stored()).name).toBe("web 2");
  });

  it("keeps the route an editor's client leaves out", async () => {
    await ctx.drizzle
      .update(hosts)
      .set({
        sshPort: 22,
        jumpHosts: JSON.stringify([{ hostId: 5 }]),
        useSocks5: true,
        socks5Host: "proxy.lan",
        socks5Port: 1080,
        socks5Username: "proxy",
      })
      .where(eq(hosts.id, hostId));
    const before = await stored();
    const res = await edit({ name: "web 2" });
    expect(res.status).toBe(200);
    expect(await stored()).toMatchObject({
      name: "web 2",
      jumpHosts: before.jumpHosts,
      useSocks5: before.useSocks5,
      socks5Host: "proxy.lan",
      socks5Port: 1080,
      socks5Username: "proxy",
    });
  });

  it.each([
    ["jump hosts", { jumpHosts: [] }],
    ["proxy", { useSocks5: false }],
  ])("refuses an editor turning off the %s", async (_name, body) => {
    await ctx.drizzle
      .update(hosts)
      .set({
        jumpHosts: JSON.stringify([{ hostId: 5 }]),
        useSocks5: true,
        socks5Host: "proxy.lan",
        socks5Port: 1080,
      })
      .where(eq(hosts.id, hostId));
    const res = await edit(body);
    expect(res.status).toBe(403);
  });

  it("leaves the tunnel in front of a host to its owner", () => {
    const groups = manifest.contributes?.settings?.host ?? [];
    const fields: { key: string; ownerOnly?: boolean }[] = [];
    const walk = (node: unknown): void => {
      if (!node || typeof node !== "object") return;
      const field = node as { key?: unknown; ownerOnly?: boolean };
      if (
        typeof field.key === "string" &&
        field.key.startsWith("cloudflareTunnel")
      ) {
        fields.push({ key: field.key, ownerOnly: field.ownerOnly });
      }
      Object.values(node).forEach(walk);
    };
    walk(groups);
    expect(fields).toHaveLength(5);
    expect(fields.every((field) => field.ownerOnly)).toBe(true);
  });
});
