/**
 * The whole way from a 2.8 or 26.12 database to a login: rows and tokens the
 * plugin left behind, core's own token move, the built-in feature, and a
 * reference in a host's fields resolved for whoever connects.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  host: {} as Record<string, unknown>,
}));

vi.mock("../../../utils/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../utils/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/index.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../database/repositories/factory.js", async () => {
  const { mockRepositoryFactory } =
    await import("../../fixtures/feature-harness.js");
  const { PluginSettingsRepository } =
    await import("../../../database/repositories/plugin-settings-repository.js");
  const { getDb } = await import("../../../database/db/index.js");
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
vi.mock("../../../utils/permission-manager.js", () => ({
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
vi.mock("../../../utils/shared-host-secrets-manager.js", () => ({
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
vi.mock("../../../utils/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => Buffer.alloc(32, 1) },
}));

import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { getDb } from "../../../database/db/index.js";
import { manifest } from "../../../features/secret-sources/manifest.js";
import { migrations } from "../../../features/secret-sources/migrations.js";
import { clearExternalSecretCache } from "../../../hosts/external-secrets.js";
import { resetSecretResolverRegistryForTests } from "../../../hosts/connect/secret-resolver-registry.js";
import { resolveHostById } from "../../../hosts/host-resolver.js";
import { resolveKeyReferences } from "../../../hosts/stored-ssh-key.js";
import { runSecretSourcesTokenMigration } from "../../../upgrade/secret-sources-token-migration.js";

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
const vault = http.createServer((req, res) => {
  requests.push(req.url ?? "");
  if (req.headers["x-vault-token"] !== "owner-token") {
    return res.writeHead(403).end("{}");
  }
  if (req.url !== "/v1/secret/data/web") return res.writeHead(404).end("{}");
  res.end(JSON.stringify({ data: { data: { user: "deploy", pass: "pw" } } }));
});

let feature: FeatureServer | null = null;

/** core's 2.8 table, with the token column the plugin's own never had. */
async function upgrade(baseUrl?: string): Promise<FeatureServer> {
  await new Promise<void>((resolve) =>
    vault.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = vault.address() as AddressInfo;
  feature = await startFeature({
    manifest,
    migrations,
    load: async () => {
      // Boot moves the tokens before any feature starts.
      await runSecretSourcesTokenMigration();
      return import("../../../features/secret-sources/index.js");
    },
    before: (sqlite) => {
      vi.mocked(getDb).mockReturnValue(drizzle(sqlite) as never);
      sqlite.exec(`
        CREATE TABLE plugin_settings (
          id integer PRIMARY KEY AUTOINCREMENT, plugin_id text NOT NULL,
          scope text NOT NULL, scope_id text, key text NOT NULL, value text,
          encrypted integer NOT NULL DEFAULT 0,
          updated_at text NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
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

beforeEach(() => {
  clearExternalSecretCache();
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

afterEach(async () => {
  await feature?.close();
  feature = null;
  resetSecretResolverRegistryForTests();
  await new Promise<void>((resolve) => vault.close(() => resolve()));
});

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
    expect(
      sources
        .filter((source: { supported: boolean }) => !source.supported)
        .map((source: { kind: string }) => source.kind)
        .sort(),
    ).toEqual([
      "aws-secrets-manager",
      "azure-key-vault",
      "gcp-secret-manager",
      "keepass",
    ]);
  });

  it("tells someone connecting that a retired source is why it fails", async () => {
    await upgrade();
    state.host.password = "kdbx://Servers/web";
    await expect(resolveHostById(42, "user-1")).rejects.toThrow(
      "KeePass secret sources are no longer supported",
    );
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
