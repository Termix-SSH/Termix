import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Request } from "express";
import { getActor } from "../../../plugins/actor.js";
import {
  sealForPlugin,
  unsealForPlugin,
} from "../../../plugins/plugin-seal.js";
import type {
  PluginBinarySpec,
  PluginProcessHandle,
} from "../../../plugins/sdk/backend.js";
import { manifest } from "../../../features/opkssh/manifest.js";
import { migrations } from "../../../features/opkssh/migrations.js";
import { startOpkssh } from "../../../features/opkssh/index.js";
import type { OpksshDeps } from "../../../features/opkssh/deps.js";
import {
  getSshAuthProvider,
  resetSshAuthRegistryForTests,
} from "../../../hosts/connect/auth-provider-registry.js";
import type { SshAuthProvider } from "../../../hosts/connect/types.js";
import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";

type Sqlite = FeatureServer["sqlite"];

/** Core's 2.8 opkssh_tokens, as db/index.ts created it. */
export const LEGACY_DDL = `
  CREATE TABLE IF NOT EXISTS opkssh_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    host_id INTEGER NOT NULL,
    ssh_cert TEXT NOT NULL,
    private_key TEXT NOT NULL,
    email TEXT,
    sub TEXT,
    issuer TEXT,
    audience TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at TEXT NOT NULL,
    last_used TEXT,
    UNIQUE(user_id, host_id),
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    FOREIGN KEY (host_id) REFERENCES ssh_data (id) ON DELETE CASCADE
  );
`;

export const PROVIDERS_CONFIG = `providers:
  - alias: google
    issuer: https://accounts.google.com
    client_id: abc
    scopes: openid email
`;

export interface FakeProcess extends PluginProcessHandle {
  file: string;
  args: string[];
  killed: string[];
  emitStdout(chunk: string): void;
  emitStderr(chunk: string): void;
  exit(code: number | null, signal?: string | null): void;
}

export function createFakeProcess(file: string, args: string[]): FakeProcess {
  const stdout: Array<(chunk: string) => void> = [];
  const stderr: Array<(chunk: string) => void> = [];
  let resolve: (value: {
    code: number | null;
    signal: string | null;
  }) => void = () => {};
  const exited = new Promise<{ code: number | null; signal: string | null }>(
    (done) => (resolve = done),
  );
  const killed: string[] = [];
  return {
    file,
    args,
    pid: 4242,
    killed,
    exited,
    onStdout: (listener) => void stdout.push(listener),
    onStderr: (listener) => void stderr.push(listener),
    kill: (signal = "SIGTERM") => {
      killed.push(signal);
      resolve({ code: null, signal });
    },
    emitStdout: (chunk) => stdout.forEach((listener) => listener(chunk)),
    emitStderr: (chunk) => stderr.forEach((listener) => listener(chunk)),
    exit: (code, signal = null) => resolve({ code, signal }),
  };
}

/** A fake terminal socket that records what it was sent. */
export function fakeSocket() {
  const sent: Array<Record<string, unknown>> = [];
  const closers: Array<() => void> = [];
  return {
    sent,
    socket: {
      send: (data: string) => sent.push(JSON.parse(data)),
      on: (_event: "close", listener: () => void) => closers.push(listener),
    },
    close: () => closers.forEach((listener) => listener()),
  };
}

export interface RawResponse {
  status: number;
  // Route bodies vary per test; asserting on them is the point.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  location: string | null;
}

export interface TestServer {
  feature: FeatureServer;
  sqlite: Sqlite;
  dataDir: string;
  processes: FakeProcess[];
  binaries: PluginBinarySpec[];
  provider: () => SshAuthProvider;
  request: (
    method: string,
    path: string,
    options?: { user?: string; headers?: Record<string, string> },
  ) => Promise<RawResponse>;
  close: () => Promise<void>;
}

/** Hosts user-1 may connect to. */
const REACHABLE = new Set(["user-1:7"]);

export async function startServer(
  options: { before?: (sqlite: Sqlite) => void } = {},
): Promise<TestServer> {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "opkssh-"));
  const processes: FakeProcess[] = [];
  const binaries: PluginBinarySpec[] = [];

  const feature = await startFeature({
    manifest,
    migrations,
    before: (sqlite) => {
      sqlite.exec("INSERT OR IGNORE INTO users (id) VALUES ('user-1')");
      sqlite.exec("INSERT OR IGNORE INTO ssh_data (id) VALUES (7)");
      options.before?.(sqlite);
    },
    load: async () => ({
      start: (ctx) => {
        const deps: OpksshDeps = {
          log: ctx.log,
          seal: (value) => sealForPlugin("opkssh", value),
          unseal: (value) => unsealForPlugin("opkssh", value),
          dataDir: () => dataDir,
          actor: () => getActor(),
          canConnect: async (userId, hostId) =>
            REACHABLE.has(`${userId}:${hostId}`),
          baseUrl: (_req: Request) => "https://termix.test",
          run: async (file, args) => {
            const child = createFakeProcess(file, args);
            processes.push(child);
            return child;
          },
          ensureBinary: async (spec) => {
            binaries.push(spec);
            return `/opt/${spec.name}`;
          },
          persist: (persistOptions) => ctx.db.persist(persistOptions),
          client: () => ctx.db.client(),
        };
        startOpkssh(ctx, deps);
      },
    }),
  });

  return {
    feature,
    sqlite: feature.sqlite,
    dataDir,
    processes,
    binaries,
    provider: () => getSshAuthProvider("opkssh")!,
    async request(method, requestPath, { user = "user-1", headers = {} } = {}) {
      const response = await fetch(`${feature.url}${requestPath}`, {
        method,
        redirect: "manual",
        headers: { ...(user ? { "x-test-user": user } : {}), ...headers },
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = text;
      }
      return {
        status: response.status,
        body: parsed,
        location: response.headers.get("location"),
      };
    },
    async close() {
      await feature.close();
      resetSshAuthRegistryForTests();
      await fs.rm(dataDir, { recursive: true, force: true });
    },
  };
}

export const env = (hostId = 7) =>
  ({
    client: {},
    userId: "user-1",
    hostId,
    purpose: "terminal",
    interactive: true,
    log: () => {},
  }) as never;

export const HOST = {
  id: 7,
  ip: "10.0.0.7",
  port: 22,
  username: "root",
  authType: "opkssh",
};
