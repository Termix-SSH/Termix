import { afterEach, describe, expect, it } from "vitest";
import type { PluginFetchInit } from "../../../plugins/sdk/backend.js";
import { ALL_PERMISSIONS, startServer, type TestServer } from "./helpers.js";

let server: TestServer;
afterEach(() => server?.close());

const VAULT = {
  name: "Team",
  kind: "hashicorp-vault",
  baseUrl: "https://vault.test",
  token: "owner-token",
};

async function start(admin = true) {
  const calls: Array<{ url: string; init: PluginFetchInit }> = [];
  server = await startServer({
    permissions: [
      ...ALL_PERMISSIONS,
      ...(admin ? ["admin.plugins.manage"] : []),
    ],
    fetch: async (url, init) => {
      calls.push({ url, init: init as PluginFetchInit });
      return Response.json({ data: { data: { key: "value" }, keys: ["app"] } });
    },
  });
  return calls;
}

describe("who can use a source", () => {
  it("keeps another user's source out of every route", async () => {
    const calls = await start();
    const { id } = (await server.request("POST", "/", { body: VAULT })).body
      .source;
    const other = (method: string, path: string, body?: unknown) =>
      server.request(method, path, { user: "user-2", body });

    expect((await other("GET", "/")).body.sources).toEqual([]);
    for (const [method, path] of [
      ["GET", `/${id}/items`],
      ["GET", `/${id}/fields?item=secret/app`],
      ["POST", `/${id}/test`],
      ["GET", `/${id}/session`],
      ["POST", `/${id}/session`],
      ["DELETE", `/${id}/session`],
      ["POST", `/${id}/session/sso`],
    ]) {
      expect((await other(method, path)).status, `${method} ${path}`).toBe(404);
    }
    const hinted = await other("POST", "/test-reference", {
      reference: `vault://secret/app#key?source=${id}`,
    });
    expect(hinted.body).toEqual({ ok: false, status: "no_source" });
    expect(calls).toEqual([]);
  });

  it("lets others list and resolve through a shared source, never its token", async () => {
    const calls = await start();
    const { id } = (
      await server.request("POST", "/", { body: { ...VAULT, shared: true } })
    ).body.source;
    const answers = [
      await server.request("GET", "/", { user: "user-2" }),
      await server.request("GET", `/${id}/items?path=secret`, {
        user: "user-2",
      }),
      await server.request("GET", `/${id}/fields?item=secret/app`, {
        user: "user-2",
      }),
      await server.request("POST", "/test-reference", {
        user: "user-2",
        body: { reference: "vault://secret/app#key" },
      }),
    ];
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(answers[3].body.ok).toBe(true);
    expect(JSON.stringify(answers)).not.toContain("owner-token");
    expect(calls.length).toBeGreaterThan(0);
    for (const { init } of calls) {
      expect(init.headers).toMatchObject({ "X-Vault-Token": "owner-token" });
    }
  });
});

describe("private addresses", () => {
  it("only allows the hosts an admin listed", async () => {
    const calls = await start();
    const { id } = (
      await server.request("POST", "/", {
        body: { ...VAULT, baseUrl: "http://169.254.169.254" },
      })
    ).body.source;
    const run = async () => {
      calls.length = 0;
      await server.request("GET", `/${id}/items?path=secret`);
      await server.request("GET", `/${id}/fields?item=secret/app`);
      await server.request("POST", `/${id}/test`);
      await server.request("POST", "/test-reference", {
        body: { reference: "vault://secret/app#key" },
      });
      expect(calls.length).toBeGreaterThanOrEqual(4);
      return calls.map(({ init }) => init.allowPrivateHosts);
    };
    for (const allowed of await run()) {
      expect(allowed).toEqual([
        "localhost",
        "127.0.0.1",
        "::1",
        "host.docker.internal",
      ]);
    }
    await server.mock.ctx.settings.set(
      "privateEndpoints",
      "vault.lan\nbad host",
    );
    for (const allowed of await run()) expect(allowed).toEqual(["vault.lan"]);
  });
});

describe("a source of a retired kind", () => {
  const RETIRED = [
    ["keepass", "KeePass"],
    ["aws-secrets-manager", "AWS Secrets Manager"],
    ["azure-key-vault", "Azure Key Vault"],
    ["gcp-secret-manager", "Google Cloud Secret Manager"],
  ];

  async function withRows() {
    const calls = await start();
    const insert = server.db.sqlite.prepare(
      "INSERT INTO p_secret_sources_sources (id, user_id, name, kind, base_url) VALUES (?, 'user-1', ?, ?, 'https://old.test')",
    );
    for (const [kind, name] of RETIRED) insert.run(kind, name, kind);
    return calls;
  }
  const rows = () =>
    server.db.sqlite
      .prepare("SELECT * FROM p_secret_sources_sources ORDER BY id")
      .all();

  it("stays listed, marked as unsupported", async () => {
    await withRows();
    const { sources } = (await server.request("GET", "/")).body;
    expect(sources).toHaveLength(4);
    for (const source of sources) expect(source.supported).toBe(false);
    const added = await server.request("POST", "/", { body: VAULT });
    expect(added.body.source.supported).toBe(true);
  });

  it.each(RETIRED)("%s fails with a clear message", async (kind, name) => {
    const calls = await withRows();
    const before = rows();
    const message = expect.stringContaining(
      `${name} secret sources are no longer supported`,
    );
    const test = await server.request("POST", `/${kind}/test`);
    expect(test.body).toEqual({ ok: false, error: message });
    for (const res of [
      await server.request("GET", `/${kind}/items`),
      await server.request("GET", `/${kind}/fields?item=x`),
      await server.request("PUT", `/${kind}`, { body: { name: "x" } }),
      await server.request("POST", "/", { body: { ...VAULT, kind } }),
    ]) {
      expect(res.status).toBe(400);
      expect(res.body.error).toEqual(message);
    }
    expect(rows()).toEqual(before);
    expect(calls).toEqual([]);
  });

  it("says so for a reference, and can be deleted by its owner", async () => {
    await withRows();
    const res = await server.request("POST", "/test-reference", {
      body: { reference: "kdbx://Servers/web" },
    });
    expect(res.body).toMatchObject({ ok: false, status: "unsupported" });
    expect((await server.request("DELETE", "/keepass")).status).toBe(200);
    expect(rows()).toHaveLength(3);
  });

  it("refuses a kind nobody ever had", async () => {
    await start();
    const res = await server.request("POST", "/", {
      body: { ...VAULT, kind: "toString" },
    });
    expect(res.body.error).toBe("Unsupported secret source kind");
  });
});
