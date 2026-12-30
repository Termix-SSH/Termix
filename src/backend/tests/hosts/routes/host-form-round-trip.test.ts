/**
 * Every field the host editor sends is stored and read back. The editor's half
 * of the trip is in src/ui/tests/hosts/editor/host-round-trip.test.ts.
 */
import { readFileSync } from "node:fs";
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

const USER = "user-1";
const pass = (_req: Request, _res: Response, next: NextFunction) => next();

vi.mock("../../../database/db/connection.js", () => ({
  getDb: () => state.ctx!.drizzle,
  getSqlite: () => null,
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
  splitSecrets: (_table: string, record: Record<string, unknown>) => ({
    plain: record,
    secrets: {},
  }),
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
      canAccessHost: async () => ({ hasAccess: true, isOwner: true }),
      hasPermission: async () => true,
      isAdmin: async () => true,
      getUserPermissions: async () => [],
    }),
  },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async () => {},
  getAuditUsername: async () => USER,
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));

const { setHostProtocolSource } =
  await import("../../../hosts/protocol-auth/registry.js");
setHostProtocolSource(
  () =>
    [
      {
        id: "rdp",
        pluginId: "remote-desktop",
        pluginName: "Remote Desktop",
        settingKey: "enableRdp",
        label: "RDP",
        credentialFields: [{ key: "domain", label: "Domain" }],
      },
    ] as never,
);

const { TestSqliteDatabase } =
  await import("../../database/repositories/test-support.js");
const { default: hostRouter } = await import("../../../hosts/routes/host.js");

const app = express();
app.use(express.json());
app.use("/host", hostRouter);

let db: InstanceType<typeof TestSqliteDatabase>;
let ctx: DatabaseContext;

beforeEach(async () => {
  db = new TestSqliteDatabase("sqlite");
  ctx = await db.connect();
  state.ctx = ctx;
  await ctx.drizzle.run(
    sql`INSERT INTO users (id, username, password_hash, is_admin) VALUES (${USER}, ${USER}, '', 1)`,
  );
});

afterEach(async () => {
  await db.close();
});

const { sshCredentials, hosts } =
  await import("../../../database/db/schema.js");

const fixture = JSON.parse(
  readFileSync(
    new URL(
      "../../../../ui/tests/hosts/editor/saved-host.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as {
  secrets: string[];
  cases: Record<string, Record<string, unknown>>;
  read: Record<string, Record<string, unknown>>;
};

/** What the editor sends when nothing was changed: no saved secrets. */
function sentAgain(sent: Record<string, unknown>) {
  const next = structuredClone(sent) as Record<string, unknown> & {
    protocolAuth: Record<string, { password?: string } | null>;
  };
  for (const secret of fixture.secrets) {
    if (secret === "socks5Password") next[secret] = null;
    else delete next[secret];
  }
  // With the password method the editor sends null for the key fields.
  for (const login of Object.values(next.protocolAuth)) delete login?.password;
  return next;
}

/** The secrets a read leaves out. A protocol login shows as hasPassword. */
async function storedSecrets(id: number) {
  const [row] = await ctx.drizzle.select().from(hosts).where(eq(hosts.id, id));
  return [
    row.password,
    row.key,
    row.keyPassword,
    row.sudoPassword,
    row.socks5Password,
  ];
}

describe("host editor round trip", () => {
  beforeEach(async () => {
    await ctx.drizzle
      .insert(sshCredentials)
      .values({ userId: USER, name: "ops", authType: "password" });
    // The jump host and parent the cases point at.
    await request(app)
      .post("/host/db/host")
      .send({ ip: "10.0.0.1", port: 22, authType: "none" });
  });

  it.each(Object.entries(fixture.cases))(
    "saves and reads back every field (%s)",
    async (name, sent) => {
      const created = await request(app).post("/host/db/host").send(sent);
      expect(created.status).toBe(200);
      const id = created.body.id as number;
      const read = async () => {
        const res = await request(app).get(`/host/db/host/${id}`);
        const {
          editVersion: _version,
          updatedAt: _updated,
          createdAt: _created,
          syncId: _sync,
          ...body
        } = res.body;
        return body;
      };
      const first = await read();
      expect(first).toEqual(fixture.read[name]);
      const secrets = await storedSecrets(id);

      const saved = await request(app)
        .put(`/host/db/host/${id}`)
        .send(sentAgain(sent));
      expect(saved.status).toBe(200);
      expect(await read()).toEqual(first);
      expect(await storedSecrets(id)).toEqual(secrets);
    },
  );

  it("drops the saved password when the sign in method changes", async () => {
    const created = await request(app)
      .post("/host/db/host")
      .send(fixture.cases.key);
    const id = created.body.id as number;
    const next = sentAgain(fixture.cases.key);
    const saved = await request(app)
      .put(`/host/db/host/${id}`)
      .send({ ...next, authType: "credential", credentialId: 1 });
    expect(saved.status).toBe(200);
    expect((await storedSecrets(id))[0]).toBeNull();
  });
});
