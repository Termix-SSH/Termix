import http from "node:http";
import type { AddressInfo } from "node:net";
import express, { type Router } from "express";
import {
  createMockCtx,
  createTestDb,
  type MockPluginContext,
  type TestDb,
  type TestDbOptions,
} from "../../../plugins/sdk/testing.js";
import type { PluginFetchInit } from "../../../plugins/sdk/backend.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import type { SshAuthProvider } from "../../../hosts/connect/types.js";
import { manifest as manifestJson } from "../../../features/vault/manifest.js";
import { migrations } from "../../../features/vault/migrations.js";
import { migrations as stepCaMigrations } from "../../../features/step-ca/migrations.js";
import { featureContextOf } from "../../fixtures/feature-context.js";

export const manifest = manifestJson as unknown as PluginManifest;

export const VAULT_ADDR = "https://vault.internal:8200";
export const SIGNED_CERT = "ssh-ed25519-cert-v01@openssh.com AAAAsigned";

/** A test database with the vault and step-ca migrations applied. */
export async function createFeatureDb(
  options: { before?: TestDbOptions["before"] } = {},
): Promise<TestDb> {
  const db = await createTestDb("vault", {
    skipMigrations: true,
    before: options.before,
  });
  for (const migration of [...migrations.sqlite, ...stepCaMigrations.sqlite]) {
    db.sqlite.exec(migration.sql);
    db.applied.push(migration.id);
  }
  return db;
}

/** A fake Vault answering the three calls the feature makes. */
export function createFakeVault(
  options: { signStatus?: number; state?: string } = {},
) {
  const calls: Array<{ url: string; init?: PluginFetchInit }> = [];
  const state = options.state ?? "vault-state-1";
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status });

  const fetch = async (url: string, init?: PluginFetchInit) => {
    calls.push({ url, init });
    const { pathname } = new URL(url);
    if (pathname === "/v1/auth/oidc/oidc/auth_url") {
      return json(200, {
        data: {
          auth_url: `https://idp.test/authorize?client_id=termix&state=${state}`,
        },
      });
    }
    if (pathname === "/v1/auth/oidc/oidc/callback") {
      return json(200, { auth: { client_token: "hvs.token" } });
    }
    if (pathname.startsWith("/v1/ssh-client-signer/sign/")) {
      if (options.signStatus && options.signStatus !== 200) {
        return json(options.signStatus, { errors: ["permission denied"] });
      }
      return json(200, { data: { signed_key: SIGNED_CERT } });
    }
    return json(404, { errors: ["not found"] });
  };
  return { fetch, calls, state };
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

type Provider = Omit<SshAuthProvider, "pluginId">;

export interface TestServer {
  db: TestDb;
  mock: MockPluginContext;
  /** The provider for an auth type: "ssh-cert", "vault" or "stepca". */
  provider: (type?: string) => Provider;
  providers: Provider[];
  request: (
    method: string,
    path: string,
    options?: { user?: string; body?: unknown },
    // Route bodies vary per test; asserting on them is the point.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => Promise<{ status: number; body: any; text: string }>;
  /** A GET on the step-ca feature's public callback. */
  stepCaCallback: (query: string) => Promise<{ status: number; text: string }>;
  close: () => Promise<void>;
}

/**
 * The feature activated against a real in-memory database, its router
 * mounted the way core mounts it: JSON parsed and the acting user taken from
 * the request. Host 7 belongs to user-1 unless hostOwner says otherwise.
 */
export async function startServer(
  options: {
    permissions?: string[];
    settings?: Record<string, unknown>;
    fetch?: (url: string, init?: PluginFetchInit) => Promise<Response>;
    before?: TestDbOptions["before"];
    hostOwner?: (hostId: number) => string | null;
    stepCaServed?: boolean;
  } = {},
): Promise<TestServer> {
  const db = await createFeatureDb({ before: options.before });
  for (const user of ["user-1", "user-2"]) {
    db.sqlite.prepare("INSERT OR IGNORE INTO users (id) VALUES (?)").run(user);
  }
  db.sqlite.prepare("INSERT OR IGNORE INTO ssh_data (id) VALUES (?)").run(7);

  let router: Router | null = null;
  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    db: db.database,
    router: () => (router = express.Router()),
    permissions: options.permissions,
    settings: options.settings,
    fetch: options.fetch,
    actor: "user-1",
  });

  const providers: Provider[] = [];
  const callback = await import("../../../features/vault/step-ca-callback.js");
  callback.setStepCaCallbackServed(options.stepCaServed ?? true);
  const { activate } = await import("../../../features/vault/activate.js");
  const ctx = await featureContextOf(mock);
  Object.assign(ctx.auth, {
    registerSshAuthProvider: (provider: (typeof providers)[number]) =>
      providers.push(provider),
  });
  await activate(ctx, {
    hostOwner: async (hostId) =>
      options.hostOwner ? options.hostOwner(hostId) : "user-1",
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    mock.setActor(req.header("x-test-user") ?? undefined);
    next();
  });
  app.get("/step-ca/callback", async (req, res) => {
    const { completeStepCaSignIn } = callback;
    const value = (name: string) =>
      typeof req.query[name] === "string"
        ? (req.query[name] as string)
        : undefined;
    const result = await completeStepCaSignIn({
      state: value("state"),
      code: value("code"),
      error: value("error"),
      error_description: value("error_description"),
    });
    res.status(result.ok ? 200 : 400).send(result.message);
  });
  app.use((req, res, next) => router!(req, res, next));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  return {
    db,
    mock,
    providers,
    provider: (type = "ssh-cert") =>
      providers.find((provider) => provider.type === type)!,
    async request(method, path, { user = "user-1", body } = {}) {
      const response = await fetch(`${base}${path}`, {
        method,
        redirect: "manual",
        headers: {
          "x-test-user": user,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = null;
      }
      return { status: response.status, body: parsed, text };
    },
    async stepCaCallback(query) {
      const response = await fetch(`${base}/step-ca/callback?${query}`);
      return { status: response.status, text: await response.text() };
    },
    async close() {
      for (const dispose of mock.disposals) await dispose();
      callback.setStepCaCallbackServed(false);
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

export const env = (userId = "user-1", hostId = 7) =>
  ({
    client: {},
    userId,
    hostId,
    purpose: "terminal",
    interactive: true,
    log: () => {},
  }) as never;

export const HOST = { id: 7, ip: "10.0.0.7", port: 22, username: "root" };

export const PROFILE = {
  name: "Prod",
  vaultAddr: VAULT_ADDR,
  sshRole: "ops",
  oidcRole: "dev",
};

export const AUTH_FAILED = {
  error: new Error("All configured authentication methods failed"),
  retries: 0,
  canRetry: false,
  methodNotAvailable: false,
};
