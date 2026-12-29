/**
 * The whole way from a 2.8 or 26.12 database to a login: rows and tokens the
 * plugin left behind, core's own token move, the built-in feature, and a
 * reference in a host's fields resolved for whoever connects.
 */

import { generateKeyPairSync } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  host: {} as Record<string, unknown>,
  /** Stands in for the clouds' own addresses, by host name. */
  clouds: {} as Record<string, (url: URL, init: RequestInit) => unknown>,
}));

// Every other address goes through the real guard.
vi.mock("../../../network/safe-outbound-fetch.js", async (original) => {
  const real =
    await original<typeof import("../../../network/safe-outbound-fetch.js")>();
  return {
    ...real,
    safeOutboundFetch: async (
      ...args: Parameters<typeof real.safeOutboundFetch>
    ) => {
      const url = new URL(args[0]);
      const cloud = state.clouds[url.hostname];
      return cloud
        ? Response.json(cloud(url, args[1]))
        : real.safeOutboundFetch(...args);
    },
  };
});
// The thread runs the built worker.js, which a test run does not have.
vi.mock("../../../features/secret-sources/keepass/open.js", async () => ({
  openKeepassFile: (
    await import("../../../features/secret-sources/keepass/read-file.js")
  ).readKeepassFile,
}));

vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../audit/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../database/repositories/factory.js", async () => {
  const { mockRepositoryFactory } =
    await import("../../fixtures/feature-harness.js");
  const { PluginSettingsRepository } =
    await import("../../../database/repositories/plugin-settings-repository.js");
  const { getDb } = await import("../../../database/db/connection.js");
  return {
    ...mockRepositoryFactory,
    createCurrentPluginRepository: () => ({
      findById: async (id: string) => ({ id }),
    }),
    createCurrentPluginSettingsRepository: () =>
      new PluginSettingsRepository({
        dialect: "sqlite",
        drizzle: getDb(),
      } as never),
    createCurrentHostResolutionRepository: () => ({
      findHostOwnerId: async () => state.host.userId,
      findHostById: async () => ({ ...state.host }),
      findCredentialByIdForUser: async () => null,
    }),
    createCurrentSharedHostAuthOverrideRepository: () => ({
      findCredentialId: async () => null,
    }),
    createCurrentRoleRepository: () => ({ listUserRoleIds: async () => [] }),
    createCurrentRbacAccessRepository: () => ({
      findActiveHostAccess: async () => ({ id: 1 }),
    }),
  };
});
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({
        hasAccess: true,
        isAdminBypass: false,
      }),
      hasPermission: async () => true,
    }),
  },
}));
vi.mock("../../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: {
    getInstance: () => ({
      // A share keeps a copy of the owner's login, references included.
      getSecretForUser: async () => ({
        username: state.host.username,
        password: state.host.password,
        authType: "password",
      }),
      snapshotForUser: async () => undefined,
    }),
  },
}));
vi.mock("../../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => Buffer.alloc(32, 1) },
}));

import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { getDb } from "../../../database/db/connection.js";
import { manifest } from "../../../features/secret-sources/manifest.js";
import { migrations } from "../../../features/secret-sources/migrations.js";
import { clearKeepassCache } from "../../../features/secret-sources/providers/keepass.js";
import { clearExternalSecretCache } from "../../../hosts/external-secrets.js";
import { resetSecretResolverRegistryForTests } from "../../../hosts/connect/secret-resolver-registry.js";
import { resolveHostById } from "../../../hosts/host-resolver.js";
import { resolveKeyReferences } from "../../../hosts/stored-ssh-key.js";
import { migrationsFromSource } from "../../../plugins/migrations.js";
import { encryptSystemSecret } from "../../../crypto/system-secret-crypto.js";
import { runSecretSourcesTokenMigration } from "../../../upgrade/secret-sources-token-migration.js";

import { kdbxFile, MASTER } from "./keepass-fixture.js";

const KINDS = [
  "onepassword-connect",
  "infisical",
  "bitwarden-sm",
  "hashicorp-vault",
  "bitwarden-cli",
  "bitwarden-vault",
  "keepass",
  "aws-secrets-manager",
  "azure-key-vault",
  "gcp-secret-manager",
];

/** A KV server that only takes the owner's token. */
const requests: string[] = [];
let kdbx = Buffer.alloc(0);
const vault = http.createServer((req, res) => {
  requests.push(req.url ?? "");
  if (req.url === "/Passwords.kdbx") {
    const login = `Basic ${Buffer.from("me:dav").toString("base64")}`;
    return req.headers.authorization === login
      ? res.end(kdbx)
      : res.writeHead(401).end();
  }
  if (req.headers["x-vault-token"] !== "owner-token") {
    return res.writeHead(403).end("{}");
  }
  if (req.url !== "/v1/secret/data/web") return res.writeHead(404).end("{}");
  res.end(JSON.stringify({ data: { data: { user: "deploy", pass: "pw" } } }));
});

let feature: FeatureServer | null = null;

const PLUGIN_SETTINGS = `
  CREATE TABLE plugin_settings (
    id integer PRIMARY KEY AUTOINCREMENT, plugin_id text NOT NULL,
    scope text NOT NULL, scope_id text, key text NOT NULL, value text,
    encrypted integer NOT NULL DEFAULT 0,
    updated_at text NOT NULL DEFAULT CURRENT_TIMESTAMP
  );`;

/** core's 2.8 table, with the token column the plugin's own never had. */
async function upgrade(baseUrl?: string): Promise<FeatureServer> {
  await new Promise<void>((resolve) =>
    vault.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = vault.address() as AddressInfo;
  feature = await startFeature({
    manifest,
    migrations,
    coreServices: true,
    load: async () => {
      // Boot moves the tokens before any feature starts.
      await runSecretSourcesTokenMigration();
      return import("../../../features/secret-sources/index.js");
    },
    before: (sqlite) => {
      vi.mocked(getDb).mockReturnValue(drizzle(sqlite) as never);
      sqlite.exec(`
        ${PLUGIN_SETTINGS}
        CREATE TABLE secret_sources (
          id text PRIMARY KEY NOT NULL, user_id text NOT NULL,
          name text NOT NULL,
          kind text DEFAULT 'onepassword-connect' NOT NULL,
          base_url text NOT NULL, token text NOT NULL,
          shared integer DEFAULT false NOT NULL,
          created_at text DEFAULT CURRENT_TIMESTAMP NOT NULL,
          updated_at text DEFAULT CURRENT_TIMESTAMP NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE cascade
        );
        INSERT INTO users (id, username) VALUES ('user-1', 'user-1');
      `);
      const insert = sqlite.prepare(
        "INSERT INTO secret_sources (id, user_id, name, kind, base_url, token) VALUES (?, 'user-1', ?, ?, ?, 'owner-token')",
      );
      for (const kind of KINDS) {
        insert.run(kind, kind, kind, baseUrl ?? `http://127.0.0.1:${port}`);
      }
    },
  });
  return feature;
}

interface OldSource {
  kind: string;
  baseUrl: string;
  /** What the 26.12 form sent as the token. */
  token: string;
}

/** The plugin's own table and sealed tokens, as 26.12 left them. */
async function upgradeFrom2612(
  sources: (local: string) => OldSource[],
): Promise<FeatureServer> {
  await new Promise<void>((resolve) =>
    vault.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = vault.address() as AddressInfo;
  const rows = sources(`http://127.0.0.1:${port}`);
  const sealed = await Promise.all(
    rows.map((row) => encryptSystemSecret(row.token)),
  );
  feature = await startFeature({
    manifest,
    migrations,
    coreServices: true,
    load: async () => {
      await runSecretSourcesTokenMigration();
      return import("../../../features/secret-sources/index.js");
    },
    before: (sqlite) => {
      vi.mocked(getDb).mockReturnValue(drizzle(sqlite) as never);
      sqlite.exec(PLUGIN_SETTINGS);
      sqlite.exec("INSERT INTO users (id, username) VALUES ('user-1', 'a')");
      for (const migration of migrationsFromSource(migrations.sqlite)) {
        sqlite.exec(migration.sql);
        sqlite
          .prepare("INSERT INTO plugin_migrations VALUES (?, ?, ?)")
          .run(manifest.id, migration.id, migration.checksum);
      }
      const addSource = sqlite.prepare(
        "INSERT INTO p_secret_sources_sources (id, user_id, name, kind, base_url) VALUES (?, 'user-1', ?, ?, ?)",
      );
      const addToken = sqlite.prepare(
        "INSERT INTO plugin_settings (plugin_id, scope, scope_id, key, value, encrypted) VALUES (?, 'secret', 'user-1', ?, ?, 1)",
      );
      rows.forEach(({ kind, baseUrl }, i) => {
        addSource.run(kind, kind, kind, baseUrl);
        addToken.run(manifest.id, `source:${kind}`, JSON.stringify(sealed[i]));
      });
    },
  });
  expect(feature.applied).toEqual([]);
  return feature;
}

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const GOOGLE_KEY = {
  type: "service_account",
  client_email: "termix@proj.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  project_id: "proj",
  token_uri: "https://oauth2.googleapis.com/token",
};
const AWS_KEY = { accessKeyId: "AK", secretAccessKey: "SK" };
const AZURE_APP = { tenantId: "t", clientId: "app", clientSecret: "cs" };

beforeEach(() => {
  clearExternalSecretCache();
  clearKeepassCache();
  state.clouds = {};
  requests.length = 0;
  state.host = {
    id: 42,
    userId: "user-1",
    name: "web",
    ip: "10.0.0.42",
    port: 22,
    username: "vault://secret/web#user",
    authType: "password",
    password: "vault://secret/web#pass",
    shareSshAuth: true,
  };
});

async function stop() {
  await feature?.close();
  feature = null;
  resetSecretResolverRegistryForTests();
  await new Promise<void>((resolve) => vault.close(() => resolve()));
}
afterEach(stop);

describe("a server upgraded with sources of every kind", () => {
  it("resolves a host's references for its owner and for a person it is shared with", async () => {
    await upgrade();
    for (const user of ["user-1", "user-2"]) {
      clearExternalSecretCache();
      expect(await resolveHostById(42, user)).toMatchObject({
        username: "deploy",
        password: "pw",
      });
    }
  });

  it("resolves a stored key's references the same way", async () => {
    await upgrade();
    expect(
      await resolveKeyReferences("user-1", "vault://secret/web#pass", null),
    ).toMatchObject({ key: "pw" });
  });

  it("does not lend the source to another user's own host", async () => {
    await upgrade();
    state.host.userId = "user-2";
    await expect(resolveHostById(42, "user-2")).rejects.toThrow(
      /no secret source is configured/,
    );
    expect(requests).toEqual([]);
  });

  it("moves every token out of the table and keeps every row", async () => {
    const { sqlite, request } = await upgrade();
    const rows = sqlite
      .prepare("SELECT id, kind, token FROM p_secret_sources_sources")
      .all() as Array<{ id: string; kind: string; token: string }>;
    expect(rows.map((row) => row.kind).sort()).toEqual([...KINDS].sort());
    expect(rows.every((row) => row.token === "")).toBe(true);
    const saved = JSON.stringify(
      sqlite.prepare("SELECT * FROM plugin_settings").all(),
    );
    expect(saved).toContain("source:keepass");
    expect(saved).not.toContain("owner-token");

    const { sources } = (await request("GET", "/")).body;
    expect(sources).toHaveLength(KINDS.length);
  });

  it("never calls a private address the admin did not list", async () => {
    const { request } = await upgrade("http://10.255.255.1:8200");
    expect(
      (await request("GET", "/hashicorp-vault/items?path=secret")).status,
    ).toBe(502);
    const test = await request("POST", "/hashicorp-vault/test");
    expect(test.body.ok).toBe(false);
    expect(test.body.error).toMatch(/private|not allowed|blocked/i);
    await expect(resolveHostById(42, "user-1")).rejects.toThrow(
      /private|not allowed|blocked/i,
    );
  });
});

describe("a 26.12 server with KeePass and cloud sources", () => {
  const CASES = [
    ["keepass", "kdbx://Servers/web%2F1", "s3cret-value"],
    ["aws-secrets-manager", "aws-sm://prod/db#password", "aws-pw"],
    ["azure-key-vault", "azkv://db-password", "azure-pw"],
    ["gcp-secret-manager", "gcpsm://proj/db", "google-pw"],
  ];

  async function upgraded() {
    kdbx = await kdbxFile();
    state.clouds = {
      "secretsmanager.eu-west-1.amazonaws.com": (_url, init) => {
        expect(JSON.stringify(init.headers)).toContain("/eu-west-1/");
        return { SecretString: '{"password":"aws-pw"}' };
      },
      "login.microsoftonline.com": () => ({ access_token: "tok" }),
      "my-vault.vault.azure.net": () => ({ value: "azure-pw" }),
      "oauth2.googleapis.com": () => ({ access_token: "tok" }),
      "secretmanager.googleapis.com": () => ({
        payload: { data: Buffer.from("google-pw").toString("base64") },
      }),
    };
    return upgradeFrom2612((local) => [
      {
        kind: "keepass",
        baseUrl: `${local}/Passwords.kdbx`,
        token: JSON.stringify({
          masterPassword: MASTER,
          httpUsername: "me",
          httpPassword: "dav",
        }),
      },
      {
        kind: "aws-secrets-manager",
        baseUrl: "https://secretsmanager.eu-west-1.amazonaws.com",
        token: JSON.stringify(AWS_KEY),
      },
      {
        kind: "azure-key-vault",
        baseUrl: "https://my-vault.vault.azure.net",
        token: JSON.stringify(AZURE_APP),
      },
      {
        kind: "gcp-secret-manager",
        baseUrl: "https://secretmanager.googleapis.com",
        // One field, so its form sent the file as it is.
        token: JSON.stringify(GOOGLE_KEY, null, 2),
      },
    ]);
  }

  it("resolves a host's reference to each of them with nothing to redo", async () => {
    const { request } = await upgraded();
    expect((await request("GET", "/")).body.sources).toHaveLength(4);
    for (const [kind, reference, password] of CASES) {
      state.host.username = "root";
      state.host.password = reference;
      for (const user of ["user-1", "user-2"]) {
        clearExternalSecretCache();
        expect(await resolveHostById(42, user), kind).toMatchObject({
          username: "root",
          password,
        });
      }
      expect(
        (await request("POST", "/test-reference", { body: { reference } }))
          .body,
      ).toEqual({ ok: true, status: "found", source: kind });
      expect((await request("POST", `/${kind}/test`)).body, kind).toMatchObject(
        { ok: true },
      );
    }
  });

  it("can be edited without typing the login again", async () => {
    const { request } = await upgraded();
    for (const [kind] of CASES) {
      const saved = await request("PUT", `/${kind}`, { body: { name: "New" } });
      expect(saved.status).toBe(200);
      expect((await request("POST", `/${kind}/test`)).body.ok, kind).toBe(true);
    }
  });

  it("keeps each of them off private addresses the admin did not list", async () => {
    const inside = "10.255.255.1";
    const signIns = {
      "login.microsoftonline.com": () => ({ access_token: "tok" }),
      "oauth2.googleapis.com": () => ({ access_token: "tok" }),
    };
    const blocked: Array<[OldSource, string]> = [
      [
        {
          kind: "keepass",
          baseUrl: `http://${inside}/a.kdbx`,
          token: JSON.stringify({ masterPassword: MASTER }),
        },
        "kdbx://a",
      ],
      [
        {
          kind: "aws-secrets-manager",
          baseUrl: `http://${inside}:4566`,
          token: JSON.stringify(AWS_KEY),
        },
        "aws-sm://a",
      ],
      [
        {
          kind: "azure-key-vault",
          baseUrl: `https://${inside}`,
          token: JSON.stringify(AZURE_APP),
        },
        "azkv://a",
      ],
      [
        {
          kind: "azure-key-vault",
          baseUrl: "https://my-vault.vault.azure.net",
          token: JSON.stringify({
            ...AZURE_APP,
            authority: `http://${inside}`,
          }),
        },
        "azkv://a",
      ],
      [
        {
          kind: "gcp-secret-manager",
          baseUrl: `https://${inside}`,
          token: JSON.stringify(GOOGLE_KEY),
        },
        "gcpsm://proj/a",
      ],
      [
        {
          kind: "gcp-secret-manager",
          baseUrl: "https://secretmanager.googleapis.com",
          token: JSON.stringify({
            ...GOOGLE_KEY,
            token_uri: `https://${inside}/token`,
          }),
        },
        "gcpsm://proj/a",
      ],
    ];
    for (const [source, reference] of blocked) {
      const { request } = await upgradeFrom2612(() => [source]);
      state.clouds = signIns;
      const res = await request("POST", "/test-reference", {
        body: { reference },
      });
      expect(res.body.ok, source.kind).toBe(false);
      expect(res.body.error, source.kind).toMatch(/private/i);
      expect((await request("GET", `/${source.kind}/items`)).status).toBe(502);
      await stop();
    }
  });
});
