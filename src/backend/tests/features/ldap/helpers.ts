import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { activate } from "../../../features/ldap/activate.js";
import { refusal } from "../../../features/ldap/login.js";
import { manifest as manifestJson } from "../../../features/ldap/manifest.js";
import { migrations } from "../../../features/ldap/migrations.js";
import type { FakeEntry } from "./fake-directory.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

// Tests of the wait itself set it back.
refusal.minMs = 0;

export const manifest = manifestJson as unknown as PluginManifest;

export const SERVICE: FakeEntry = {
  dn: "cn=service,dc=example,dc=com",
  password: "svc",
  attrs: { cn: "service" },
};
export const BOB: FakeEntry = {
  dn: "uid=bob,ou=people,dc=example,dc=com",
  password: "hunter2",
  attrs: { uid: "bob", cn: "Bob Builder", mail: "bob@example.com" },
};

/** The settings the plugin's form stored, for a directory on this port. */
export function configFor(port: number) {
  return {
    host: "127.0.0.1",
    port,
    useTLS: false,
    tlsCaCert: "",
    tlsSkipVerify: false,
    bindDN: SERVICE.dn,
    bindPassword: "svc",
    userSearchBase: "ou=people,dc=example,dc=com",
    userSearchFilter: "(uid={{username}})",
    usernameAttribute: "uid",
    groupSearchBase: "ou=groups,dc=example,dc=com",
    adminGroup: "admins",
    allowedUsers: "@example.com",
  };
}

export function group(cn: string, ...members: string[]): FakeEntry {
  return { dn: `cn=${cn},ou=groups,dc=example,dc=com`, attrs: { cn }, members };
}

export interface TestServer {
  db: TestDb;
  mock: MockPluginContext;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<{ status: number; body: any }>;
  /** Signs in the way core calls the login method. */
  signIn: (
    instance: string | number | null,
    body: Record<string, unknown>,
  ) => Promise<unknown>;
  close: () => Promise<void>;
}

export async function startServer(
  options: {
    permissions?: string[];
    linkedUsers?: Record<string, number>;
    loginAttemptLimit?: number;
    before?: (sqlite: TestDb["sqlite"]) => void;
    pluginWasOff?: boolean;
  } = {},
): Promise<TestServer> {
  const db = await createTestDb("ldap", { skipMigrations: true });
  for (const migration of migrations.sqlite) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  options.before?.(db.sqlite);
  db.sqlite
    .prepare("INSERT INTO users (id, username, is_admin) VALUES (?, ?, 1)")
    .run("admin", "admin");

  let router: Router | null = null;
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions,
    linkedUsers: options.linkedUsers,
    loginAttemptLimit: options.loginAttemptLimit,
  });
  await activate(await featureContextOf(mock), {
    pluginWasOff: options.pluginWasOff,
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") || undefined);
    next();
  });
  app.use((req, res, next) => router!(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    db,
    mock,
    async request(method, path, { user = "admin", body } = {}) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: { "x-test-user": user, "content-type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    signIn: (instance, body) =>
      mock.auth.loginMethods[0].verify!(
        { body, query: {}, headers: {}, ip: "10.0.0.1" },
        instance === null ? (null as never) : String(instance),
      ),
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}
