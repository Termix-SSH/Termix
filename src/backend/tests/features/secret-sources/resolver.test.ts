import { describe, expect, it, vi } from "vitest";
import { createMockCtx } from "../../../plugins/sdk/testing.js";
import { createSecretSourceRepository } from "../../../features/secret-sources/repository.js";
import { createTokenStore } from "../../../features/secret-sources/token-store.js";
import {
  registerSecretResolvers,
  splitSourceHint,
  withSourceHint,
} from "../../../features/secret-sources/resolver.js";
import { createVaultSessions } from "../../../features/secret-sources/bitwarden/vault-sessions.js";
import { sources } from "../../../features/secret-sources/tables.js";
import { createFeatureDb, manifest } from "./helpers.js";

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response;
}

async function setUp(fetchMock: ReturnType<typeof vi.fn>) {
  const db = await createFeatureDb();
  for (const user of ["owner-1", "user-2"]) {
    db.sqlite
      .prepare("INSERT INTO users (id, username) VALUES (?, ?)")
      .run(user, user);
  }

  const mock = createMockCtx({
    sandbox: true,
    pluginId: manifest.id,
    manifest,
    capabilities: manifest.capabilities,
    db: db.database,
    actor: "owner-1",
    fetch: fetchMock as never,
  });

  const table = await mock.ctx.db.define(sources);
  const repository = createSecretSourceRepository(mock.ctx.db, table as never);
  const tokenStore = createTokenStore(mock.ctx);
  registerSecretResolvers(
    { ctx: mock.ctx, tokenStore, sessions: createVaultSessions(mock.ctx) },
    repository,
  );

  const resolve = mock.auth.secretResolvers.get("op");
  if (!resolve) throw new Error("resolver was not registered");

  return {
    db,
    repository,
    tokenStore,
    resolve,
    resolvers: mock.auth.secretResolvers,
    fetchMock,
  };
}

describe("op:// secret resolver", () => {
  it("registers under the declared scheme", async () => {
    const { resolve } = await setUp(vi.fn());
    expect(typeof resolve).toBe("function");
  });

  it("resolves through the owner's source", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse([{ id: "vid", name: "Infra" }]))
      .mockResolvedValueOnce(jsonResponse([{ id: "iid", title: "prod-db" }]))
      .mockResolvedValueOnce(
        jsonResponse({
          fields: [{ id: "f1", label: "password", value: "s3cret" }],
        }),
      );
    const { repository, tokenStore, resolve } = await setUp(fetchMock);

    const source = await repository.create({
      id: "src-1",
      userId: "owner-1",
      name: "n",
      kind: "onepassword-connect",
      baseUrl: "https://connect.internal",
      shared: false,
    });
    await tokenStore.set(source.id, "tok");

    const value = await resolve("owner-1", "op://Infra/prod-db/password");
    expect(value).toBe("s3cret");
  });

  it("fails clearly with no configured source", async () => {
    const { resolve } = await setUp(vi.fn());
    await expect(
      resolve("nobody", "op://Infra/prod-db/password"),
    ).rejects.toThrow(/no secret source is configured/);
  });

  it("rejects a malformed reference", async () => {
    const { resolve } = await setUp(vi.fn());
    await expect(resolve("owner-1", "op://only-two")).rejects.toThrow(
      /Invalid secret reference/,
    );
  });
});

const VAULT = {
  userId: "owner-1",
  name: "n",
  kind: "hashicorp-vault",
  shared: false,
};
const kv = (value: string) => jsonResponse({ data: { data: { key: value } } });

describe("which source a reference uses", () => {
  it("never uses another user's own source", async () => {
    const { repository, tokenStore, resolvers, fetchMock } = await setUp(
      vi.fn(),
    );
    await repository.create({ ...VAULT, id: "a", baseUrl: "https://a.test" });
    await tokenStore.set("a", "tok-a");
    const resolve = resolvers.get("vault")!;
    for (const reference of [
      "vault://secret/app#key",
      "vault://secret/app#key?source=a",
    ]) {
      await expect(resolve("user-2", reference)).rejects.toThrow(
        /no secret source is configured/,
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the source a reference names, else the first", async () => {
    const { repository, tokenStore, resolvers, fetchMock } = await setUp(
      vi.fn(async (url: string) => kv(new URL(url).hostname)),
    );
    for (const id of ["a", "b"]) {
      await repository.create({ ...VAULT, id, baseUrl: `https://${id}.test` });
      await tokenStore.set(id, `tok-${id}`);
    }
    const resolve = resolvers.get("vault")!;
    const read = (reference: string) => resolve("owner-1", reference);
    expect(await read("vault://secret/app#key")).toBe("a.test");
    expect(await read("vault://secret/app#key?source=b")).toBe("b.test");
    expect(await read("vault://secret/app#key?source=gone")).toBe("a.test");
    expect(fetchMock.mock.calls[1][1].headers["X-Vault-Token"]).toBe("tok-b");
  });

  it("adds the source to a reference that has a query already", () => {
    const hinted = withSourceHint("op://a/b/c?ssh-format=openssh", "s-1");
    expect(hinted).toBe("op://a/b/c?ssh-format=openssh&source=s-1");
    expect(splitSourceHint(hinted)).toEqual({
      reference: "op://a/b/c?ssh-format=openssh",
      sourceId: "s-1",
    });
  });
});

describe("retired kinds", () => {
  it.each([
    ["kdbx", "kdbx://Servers/web", "KeePass"],
    ["aws-sm", "aws-sm://prod/db#password", "AWS Secrets Manager"],
    ["azkv", "azkv://db-password", "Azure Key Vault"],
    ["gcpsm", "gcpsm://project/db", "Google Cloud Secret Manager"],
  ])("%s says it is no longer supported", async (scheme, reference, name) => {
    const { resolvers, fetchMock } = await setUp(vi.fn());
    await expect(resolvers.get(scheme)!("owner-1", reference)).rejects.toThrow(
      `${name} secret sources are no longer supported`,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
