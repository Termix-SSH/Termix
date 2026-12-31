import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
  type TestDb,
} from "../../../plugins/sdk/testing.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import type {
  PluginHostSummary,
  PluginSshHost,
} from "../../../plugins/sdk/backend.js";
import {
  startLocalSshServer,
  type LocalSshServer,
} from "../../fixtures/local-ssh-server.js";
import { featureContextOf } from "../../fixtures/feature-context.js";
import { manifest as manifestJson } from "../../../features/file-manager/manifest.js";
import { migrations } from "../../../features/file-manager/migrations.js";

/** The repo root, for tests that read source files. */
export const repoDir = fileURLToPath(
  new URL("../../../../..", import.meta.url),
);

/** A test database with the feature's own migrations applied. */
export async function createFeatureDb(
  options: Parameters<typeof createTestDb>[1] = {},
): Promise<TestDb> {
  const db = await createTestDb("file-manager", {
    skipMigrations: true,
    before: options.before,
  });
  for (const migration of migrations.sqlite) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  return db;
}
export const manifest = manifestJson as unknown as PluginManifest;

export interface TestServer {
  db: TestDb;
  /** For raw requests the JSON helper can't make. */
  baseUrl: string;
  mock: MockPluginContext;
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
  ) => Promise<{ status: number; body: any }>;
  close: (keepDb?: boolean) => Promise<void>;
}

/**
 * The plugin activated against a real in-memory database, its router mounted
 * on an express app the way core mounts it: JSON parsed, the acting user set
 * from the request, everything else left to the plugin.
 */
export async function startServer(
  options: {
    permissions?: string[];
    users?: string[];
    /** An earlier server's database, to act like a restart. */
    db?: TestDb;
    sshHosts?: PluginSshHost[];
    /** Replaces ctx.ssh.connect, for tests that dial a real server. */
    sshConnect?: MockPluginContext["ctx"]["ssh"]["connect"];
  } = {},
): Promise<TestServer> {
  const db = options.db ?? (await createFeatureDb());
  for (const user of options.users ?? ["user-1", "user-2"]) {
    db.sqlite
      .prepare("INSERT OR IGNORE INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }

  let router: Router | null = null;
  const mock = createMockCtx({
    pluginId: manifest.id,
    manifest,
    sandbox: true,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions ?? ["file-manager.use"],
    sshHosts: options.sshHosts,
    hosts: options.sshHosts as unknown as PluginHostSummary[] | undefined,
  });

  if (options.sshConnect) {
    Object.assign(mock.ctx.ssh, { connect: options.sshConnect });
  }

  const { activate } =
    await import("../../../features/file-manager/activate.js");
  await activate(await featureContextOf(mock));

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? undefined);
    next();
  });
  app.use((req, res, next) => router!(req, res, next));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;

  return {
    db,
    baseUrl: `http://127.0.0.1:${port}`,
    mock,
    async request(method, path, { user = "user-1", body: given } = {}) {
      const body = method === "GET" ? undefined : given;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          "x-test-user": user,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null };
    },
    async close(keepDb = false) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!keepDb) db.close();
    },
  };
}

export interface LiveHost {
  ssh: LocalSshServer;
  server: TestServer;
  /** The temp folder the host serves. */
  root: string;
  /** Signs in again, for after a drop. */
  connect: () => Promise<void>;
  post: (
    route: string,
    body?: Record<string, unknown>,
    method?: string,
  ) => Promise<{ status: number; body: any }>;
  /** Uploads one file the way the browser does. */
  upload: (
    folder: string,
    name: string,
    content: Buffer,
    fields?: Record<string, string>,
  ) => Promise<{ status: number; body: any }>;
  close: () => Promise<void>;
}

/** A server with session "s1" signed in to a real SSH host over a folder. */
export async function startLiveHost(): Promise<LiveHost> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fm-")));
  const ssh = await startLocalSshServer(root);
  const host = {
    id: 1,
    ip: "127.0.0.1",
    port: ssh.port,
    username: "tester",
    userId: "user-1",
    authType: "password",
    password: "secret",
  };
  const server = await startServer({
    sshHosts: [host, { ...host, id: 2, username: "$ask" }],
  });
  const post: LiveHost["post"] = (route, body = {}, method = "POST") =>
    server.request(method, route, { body: { sessionId: "s1", ...body } });
  const connect = async () => {
    const res = await post("/connect", { hostId: 1, ...host });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
  };
  await connect();
  return {
    ssh,
    server,
    root,
    connect,
    post,
    upload: async (folder, name, content, fields = {}) => {
      const form = new FormData();
      const all = { sessionId: "s1", path: folder, ...fields };
      for (const [key, value] of Object.entries(all)) form.append(key, value);
      form.append("file", new Blob([new Uint8Array(content)]), name);
      const res = await fetch(`${server.baseUrl}/uploadFileStream`, {
        method: "POST",
        headers: { "x-test-user": "user-1" },
        body: form,
      });
      return { status: res.status, body: await res.json() };
    },
    close: async () => {
      await post("/disconnect");
      await server.close();
      await ssh.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
