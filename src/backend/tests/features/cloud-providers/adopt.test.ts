import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PluginContext } from "../../../plugins/sdk/backend.js";
import { buildTable } from "../../../plugins/sdk/table-builder.js";
import type { PluginTableDefinition } from "../../../plugins/sdk/db.js";
import { migrations } from "../../../features/cloud-providers/migrations.js";
import { PROVIDERS } from "../../../features/cloud-providers/providers/index.js";
import { setUp, USER } from "../../hosts/sources/support.js";
import { fakeFetch, json, KEYS, provider } from "./fake-cloud.js";

const mocks = vi.hoisted(() => ({ linked: false }));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));
vi.mock("../../../utils/user-keys.js", () => {
  const key = Buffer.alloc(32, 7);
  return {
    UserKeyManager: {
      getInstance: () => ({ getUserDEK: () => key, tryGetUserDEK: () => key }),
    },
  };
});

const { DataCrypto } = await import("../../../utils/data-crypto.js");
DataCrypto.initialize();
const { reconcile } = await import("../../../hosts/sources/reconcile.js");
const { adoptAccounts, splitKeys } =
  await import("../../../features/cloud-providers/adopt.js");
const { cloudSource } =
  await import("../../../features/cloud-providers/source.js");

let t: Awaited<ReturnType<typeof setUp>>;
let ctx: PluginContext;
const log = { info: vi.fn(), warn: vi.fn() };

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.linked = false;
  t = await setUp("cloud-providers");
  await t.adapter.exec(migrations.sqlite[0].sql);
  await t.adapter.exec(`
    INSERT INTO ssh_credentials (id, user_id, name, auth_type, username)
    VALUES (7, 'user-1', 'Key', 'key', 'root');
  `);
  ctx = {
    log,
    asUser: async (_user: string, run: () => unknown) => run(),
    hosts: t.fake.hosts,
    secrets: {
      unseal: async (value: string) =>
        value.startsWith("sealed:") ? value.slice(7) : null,
    },
    db: {
      define: async (table: PluginTableDefinition) =>
        buildTable("cloud-providers", table, "sqlite"),
      client: async () => t.context.drizzle,
      persist: async () => {},
    },
  } as unknown as PluginContext;
});
afterEach(() => t.adapter.close());

const sql = (value: unknown) =>
  value === null || value === undefined
    ? "NULL"
    : typeof value === "number"
      ? String(value)
      : `'${String(value).replaceAll("'", "''")}'`;

async function insert(table: string, row: Record<string, unknown>) {
  await t.adapter.exec(
    `INSERT INTO p_cloud_providers_${table} (${Object.keys(row).join(", ")})
     VALUES (${Object.values(row).map(sql).join(", ")});`,
  );
}

const account = (values: Record<string, unknown> = {}) =>
  insert("accounts", {
    id: 1,
    owner_id: USER,
    provider: "hetzner",
    name: "Prod",
    credentials: `sealed:${JSON.stringify(KEYS.hetzner)}`,
    folder: null,
    default_user: "ops",
    default_credential_id: 7,
    address_preference: "public-first",
    sync_mode: "auto",
    interval_minutes: 30,
    on_removed: "mark",
    status: "ok",
    last_sync_at: "2026-12-01T10:00:00.000Z",
    ...values,
  });

/** A host the plugin made, with the hash it kept of what it wrote. */
async function imported(
  instanceId: string,
  host: Record<string, unknown> = {},
  link: Record<string, unknown> = {},
) {
  const tags = ["cloud:hetzner", "cloud:fsn1"];
  const made = { name: `vm${instanceId}`, ip: `5.5.5.${instanceId}` };
  const row = await t.fake.addByHand({
    ...made,
    folder: "Prod",
    tags: tags.join(","),
    ...host,
  });
  await insert("instances", {
    account_id: 1,
    instance_id: instanceId,
    host_id: row.id,
    signature: createHash("sha256")
      .update(JSON.stringify([made.name, made.ip, tags]))
      .digest("hex")
      .slice(0, 40),
    state: "running",
    ...link,
  });
  return row;
}

const adopt = () =>
  adoptAccounts(
    ctx,
    t.store,
    async (id) => (id === 7 ? { id: 7 } : null) as never,
  );
const rows = async (table: string) =>
  t.context.drizzle.all(
    `SELECT * FROM p_cloud_providers_${table}` as never,
  ) as unknown[];

async function sync(servers: Array<Record<string, unknown>>) {
  const [source] = await t.store.listByUser(USER);
  const type = cloudSource(
    { fetch: fakeFetch(() => json({ servers })), hosts: t.fake.hosts },
    provider("hetzner"),
  );
  const config = JSON.parse(source.config);
  return reconcile({
    source,
    config,
    type,
    listing: await type.list({
      userId: USER,
      config,
      secrets: t.store.openSecrets(source),
      quick: false,
      known: new Set(),
    }),
    store: t.store,
    onError: (_name, error) => t.errors.push(error),
  });
}
const server = (id: number, values: Record<string, unknown> = {}) => ({
  id,
  name: `vm${id}`,
  status: "running",
  public_net: { ipv4: { ip: `5.5.5.${id}` } },
  location: { name: "fsn1" },
  ...values,
});

describe("cloud accounts of 26.12", () => {
  it("become sources with their keys, settings and hosts", async () => {
    await account();
    const kept = await imported("1");
    await imported("2");
    await adopt();

    const [source] = await t.store.listByUser(USER);
    expect(source).toMatchObject({
      type: "hetzner",
      name: "Prod",
      username: "ops",
      authType: "credential",
      credentialId: 7,
      folder: null,
      placement: "folder",
      keepInSync: true,
      intervalMinutes: 30,
      onGone: "tag",
      lastStatus: "ok",
      lastSyncAt: "2026-12-01T10:00:00.000Z",
    });
    expect(t.store.openSecrets(source)).toEqual(KEYS.hetzner);
    expect(source.secrets).not.toContain("hidden");
    expect(source.config).not.toContain("hidden");
    // The old copy of the key is gone, so the next start has nothing to do.
    expect(await rows("accounts")).toEqual([]);
    expect(await rows("instances")).toEqual([]);
    await adopt();
    expect(await t.store.listByUser(USER)).toHaveLength(1);

    // 1 was renamed and moved, 2 is gone, 3 is new.
    const result = await sync([
      server(1, { name: "web", public_net: { ipv4: { ip: "6.6.6.6" } } }),
      server(3),
    ]);
    expect(result).toMatchObject({ created: 1, updated: 1, gone: 1 });
    expect(t.errors).toEqual([]);
    expect(await t.fake.byName("web")).toMatchObject({
      id: kept.id,
      ip: "6.6.6.6",
    });
    expect((await t.fake.byName("vm2"))?.tags).toContain("cloud:missing");
    expect(await t.fake.byName("vm3")).toMatchObject({
      username: "ops",
      credentialId: 7,
    });
    expect(await t.fake.all()).toHaveLength(3);
  });

  it("keep what was changed by hand, and drop the old state tag", async () => {
    await account();
    const host = await imported("1", {
      name: "Mine",
      folder: "Work",
      tags: "own,cloud:hetzner,cloud:fsn1,cloud:stopped",
    });
    await adopt();
    await sync([server(1, { public_net: { ipv4: { ip: "6.6.6.6" } } })]);
    expect((await t.fake.all())[0]).toMatchObject({
      id: host.id,
      name: "Mine",
      folder: "Work",
      ip: "6.6.6.6",
      tags: "own,cloud:hetzner,cloud:fsn1",
    });
  });

  it("know a host that was gone already, and take the tag off when it is back", async () => {
    await account();
    await imported(
      "1",
      { tags: "cloud:hetzner,cloud:fsn1,cloud:missing" },
      { state: "gone" },
    );
    await adopt();
    const [source] = await t.store.listByUser(USER);
    expect((await t.store.listLinks([source.id]))[0].goneAt).toBeTruthy();
    await sync([server(1)]);
    expect((await t.fake.all())[0].tags).toBe("cloud:hetzner,cloud:fsn1");
    expect((await t.store.listLinks([source.id]))[0].goneAt).toBeNull();
  });

  it.each([
    [{ sync_mode: "manual" }, { keepInSync: false }],
    [{ interval_minutes: 1 }, { intervalMinutes: 5 }],
    [{ on_removed: "keep" }, { onGone: "keep" }],
    [{ on_removed: "delete" }, { onGone: "delete" }],
    [{ folder: "Cloud" }, { folder: "Cloud" }],
    [{ status: "error" }, { lastStatus: null }],
    [
      { default_credential_id: 9 },
      { authType: "none", credentialId: null, username: "ops" },
    ],
  ])("with %o become %o", async (old, now) => {
    await account(old);
    await adopt();
    expect((await t.store.listByUser(USER))[0]).toMatchObject(now);
  });

  it("stay as they are when the keys cannot be read, and move later", async () => {
    await account({ credentials: "broken" });
    await account({ id: 2, name: "Other" });
    await adopt();
    expect(await rows("accounts")).toHaveLength(1);
    expect(await t.store.listByUser(USER)).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("hidden");
    await t.adapter.exec(
      `UPDATE p_cloud_providers_accounts SET credentials = ${sql(`sealed:${JSON.stringify(KEYS.hetzner)}`)};`,
    );
    await adopt();
    expect(await rows("accounts")).toHaveLength(0);
    expect(await t.store.listByUser(USER)).toHaveLength(2);
  });

  it("are not doubled after a start that stopped halfway", async () => {
    await account();
    await imported("1");
    // One the user made with the same name is not the plugin's.
    await t.addSource({ type: "hetzner", name: "Prod" });
    const saveLink = vi
      .spyOn(t.store, "saveLink")
      .mockRejectedValueOnce(new Error("disk full"));
    await adopt();
    expect(saveLink).toHaveBeenCalledTimes(1);
    expect(await rows("accounts")).toHaveLength(1);
    await adopt();
    const sources = await t.store.listByUser(USER);
    expect(sources).toHaveLength(2);
    expect(await t.store.listLinks([sources[1].id])).toHaveLength(1);
  });

  it("wait on a linked desktop, whose server has them", async () => {
    mocks.linked = true;
    await account();
    await adopt();
    expect(await rows("accounts")).toHaveLength(1);
    expect(await t.store.listByUser(USER)).toEqual([]);
  });

  it.each(PROVIDERS.map(({ id }) => id))(
    "keep every key of %s, with no secret in the open",
    (id) => {
      const { config, secrets } = splitKeys(provider(id), KEYS[id]);
      expect(
        Object.fromEntries(
          Object.entries({ ...config, ...secrets }).filter(
            ([, value]) => value,
          ),
        ),
      ).toEqual(
        Object.fromEntries(
          Object.entries(KEYS[id]).map(([key, value]) => [key, value.trim()]),
        ),
      );
      expect(Object.keys(secrets).length).toBeGreaterThan(0);
      expect(JSON.stringify(config)).not.toContain("hidden");
      expect(JSON.stringify(config)).not.toContain("PRIVATE KEY");
    },
  );
});
