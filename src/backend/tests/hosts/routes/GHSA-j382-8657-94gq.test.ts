/** GHSA-j382-8657-94gq. Runs against a real SQLite database. */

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
const REFERENCE = "op://owner/other/password";
const PRIVATE_HOST = 77;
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
      canAccessHost: async (_user: string, id: number) => ({
        hasAccess: id !== PRIVATE_HOST,
        isOwner: false,
      }),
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
const { hosts, sshCredentials, credentialAccess } =
  await import("../../../database/db/schema.js");
const { setHostProtocolSource } =
  await import("../../../hosts/protocol-auth/registry.js");
const { default: hostRouter } = await import("../../../hosts/routes/host.js");
const { registerCredentialChangeRoutes } =
  await import("../../../credentials/routes/credential-change-routes.js");

const app = express();
app.use(express.json());
app.use("/host", hostRouter);
const logins = express.Router();
registerCredentialChangeRoutes(logins);
app.use("/credentials", logins);

let db: InstanceType<typeof TestSqliteDatabase>;
let ctx: DatabaseContext;
let hostId: number;

beforeEach(async () => {
  setHostProtocolSource(() => [
    {
      id: "vnc",
      credentialFields: [{ key: "ticket", secret: true }],
      pluginId: "remote-desktop",
      pluginName: "Remote desktop",
    },
  ]);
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
      username: "op://owner/web/username",
      authType: "password",
      folder: "Web",
      useSocks5: true,
      socks5Host: "proxy",
      socks5Port: 1080,
      socks5Username: "op://owner/proxy/username",
      jumpHosts: JSON.stringify([{ hostId: PRIVATE_HOST }]),
    })
    .returning({ id: hosts.id });
  hostId = row.id;
});

afterEach(async () => {
  setHostProtocolSource(() => []);
  await db.close();
});

const edit = (body: Record<string, unknown>) =>
  request(app)
    .put(`/host/db/host/${hostId}`)
    .send({
      name: "web",
      ip: "10.0.0.5",
      port: 22,
      useSocks5: true,
      socks5Host: "proxy",
      socks5Port: 1080,
      jumpHosts: [{ hostId: PRIVATE_HOST }],
      ...body,
    });

const stored = async () =>
  (await ctx.drizzle.select().from(hosts).where(eq(hosts.id, hostId)))[0];

describe("GHSA-j382-8657-94gq shared host", () => {
  it.each([
    ["the username", { username: REFERENCE }],
    [
      "a proxy login",
      {
        useSocks5: true,
        socks5Host: "proxy",
        socks5Port: 1080,
        socks5Password: REFERENCE,
      },
    ],
    [
      "the owner's proxy login on another proxy",
      {
        useSocks5: true,
        socks5Host: "192.0.2.9",
        socks5Port: 1080,
        socks5Username: "op://owner/proxy/username",
      },
    ],
    [
      "a remote desktop login",
      { protocolAuth: { vnc: { password: REFERENCE } } },
    ],
    [
      "a remote desktop secret",
      { protocolAuth: { vnc: { fields: { ticket: REFERENCE } } } },
    ],
  ])("refuses a new vault reference as %s", async (_name, body) => {
    const res = await edit({ ...body, name: "web 2" });
    expect([res.status, res.body.error]).toEqual([
      403,
      "Only the owner can point a login at something in a vault",
    ]);
    expect((await stored()).name).toBe("web");
  });

  it("refuses a jump host the editor can't reach", async () => {
    await ctx.drizzle.update(hosts).set({ jumpHosts: null });
    const res = await edit({ jumpHosts: [{ hostId: PRIVATE_HOST }] });
    expect(res.status).toBe(403);
    expect((await stored()).jumpHosts).toBeNull();
  });

  it.each([
    ["address", { ip: "192.0.2.9" }],
    ["port", { ip: "10.0.0.5", port: 2222 }],
  ])(
    "refuses another %s behind a jump host the editor can't use",
    async (_name, body) => {
      const res = await edit({
        ...body,
        jumpHosts: [{ hostId: PRIVATE_HOST }],
      });
      expect(res.status).toBe(403);
      const row = await stored();
      expect([row.ip, row.port]).toEqual(["10.0.0.5", 22]);
    },
  );

  it("saves the rest and keeps what the owner put there", async () => {
    const res = await edit({
      name: "web 2",
      ip: "10.0.0.5",
      username: "op://owner/web/username",
      useSocks5: true,
      socks5Host: "proxy",
      socks5Port: 1080,
      socks5Username: "op://owner/proxy/username",
      jumpHosts: [{ hostId: PRIVATE_HOST }],
      folder: "Another folder",
    });
    expect(res.status).toBe(200);
    const row = await stored();
    expect([row.name, row.username, row.folder]).toEqual([
      "web 2",
      "op://owner/web/username",
      "Web",
    ]);
    expect(JSON.parse(row.jumpHosts!)).toHaveLength(1);
  });
});

describe("GHSA-j382-8657-94gq shared login", () => {
  it.each(["username", "password", "keyPassword"])(
    "refuses a new vault reference as %s",
    async (field) => {
      const [{ id }] = await ctx.drizzle
        .insert(sshCredentials)
        .values({
          userId: OWNER,
          name: "ops",
          username: "root",
          authType: "password",
          password: "old",
        })
        .returning({ id: sshCredentials.id });
      await ctx.drizzle.insert(credentialAccess).values({
        credentialId: id,
        userId: USER,
        grantedBy: OWNER,
        permissionLevel: "manage",
      });
      const save = (value: string) =>
        request(app)
          .put(`/credentials/${id}`)
          .send({ [field]: value });
      expect((await save(REFERENCE)).status).toBe(403);
      expect((await save("typed")).status).toBe(200);
    },
  );
});
