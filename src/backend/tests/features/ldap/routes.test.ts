import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { selfSignedPair } from "../../tls/test-certs.js";
import { startDirectory, type FakeDirectory } from "./fake-directory.js";
import {
  BOB,
  configFor,
  group,
  SERVICE,
  startServer,
  type TestServer,
} from "./helpers.js";

let directory: FakeDirectory;
let server: TestServer | null = null;

beforeEach(async () => {
  directory = await startDirectory({ entries: [SERVICE, BOB] });
});

afterEach(async () => {
  await server?.close();
  server = null;
  await directory.close();
});

async function withDirectory(options: Parameters<typeof startServer>[0] = {}) {
  server = await startServer(options);
  const created = await server.request("POST", "/providers", {
    body: { name: "Corp LDAP", config: configFor(directory.port) },
  });
  expect(created.status).toBe(201);
  return { s: server, id: created.body.id as number };
}

describe("directory settings", () => {
  it("seal the bind password and never send it back", async () => {
    const { s, id } = await withDirectory();
    const stored = s.db.sqlite
      .prepare("SELECT config FROM p_ldap_providers WHERE id = ?")
      .get(id) as { config: string };
    expect(JSON.parse(stored.config).bindPassword).toMatch(/^sealed:/);

    const listed = await s.request("GET", "/providers");
    expect(listed.body.providers[0]).toMatchObject({
      name: "Corp LDAP",
      hasBindPassword: true,
    });
    expect(JSON.stringify(listed.body)).not.toContain("bindPassword");
  });

  it("keep the bind password when an edit leaves it empty", async () => {
    const { s, id } = await withDirectory();
    const updated = await s.request("PUT", `/providers/${id}`, {
      body: {
        name: " Head office ",
        displayOrder: 2,
        config: { usernameAttribute: "mail", bindPassword: "" },
      },
    });
    expect(updated.body).toMatchObject({
      name: "Head office",
      displayOrder: 2,
      hasBindPassword: true,
      config: { usernameAttribute: "mail", host: "127.0.0.1" },
    });
    await expect(
      s.signIn(id, { username: "bob", password: "hunter2" }),
    ).resolves.toMatchObject({ subject: "bob@example.com" });
  });

  it.each([
    [{ host: "ldap2.example" }],
    [{ port: 1389 }],
    [{ useTLS: true }],
    [{ tlsSkipVerify: true }],
  ])("ask for the bind password again for %j", async (change) => {
    const { s, id } = await withDirectory();
    const path = `/providers/${id}`;
    const refused = await s.request("PUT", path, { body: { config: change } });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/bind password again/);
    const tested = await s.request("POST", "/providers/test", {
      body: { id, config: change },
    });
    expect(tested.status).toBe(400);
    expect(directory.connections).toBe(0);
    const saved = await s.request("PUT", path, {
      body: { config: { ...change, bindPassword: "svc" } },
    });
    expect(saved.status).toBe(200);
  });

  it.each([
    [{ host: "" }, /host/],
    [{ port: 70000 }, /port/],
    [{ host: 5 }, /host must be text/],
    [{ bindDN: "x".repeat(5000) }, /too long/],
    [{ userSearchFilter: "(uid=bob)" }, /\{\{username\}\}/],
    [{ userSearchFilter: "(&(uid={{username}})" }, /valid LDAP filter/],
    [{ groupFilter: "(member={{dn}}" }, /groupFilter/],
    [{ groupSearchBase: "" }, /groupSearchBase/],
    [{ tlsCaCert: "not a certificate" }, /PEM/],
  ])("are refused with %j", async (change, error) => {
    server = await startServer();
    const response = await server.request("POST", "/providers", {
      body: {
        name: "X",
        config: { ...configFor(directory.port), ...change },
      },
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(error);
  });

  it.each([
    [{ config: {} }],
    [{ name: "x".repeat(300) }],
    [{ name: "X", config: [] }],
    [{ name: "X", config: { host: "a" } }],
  ])("are refused as a whole with %j", async (body) => {
    server = await startServer();
    expect((await server.request("POST", "/providers", { body })).status).toBe(
      400,
    );
  });

  it("take a PEM certificate and never both kinds of TLS", async () => {
    const { certificate } = await selfSignedPair();
    server = await startServer();
    const created = await server.request("POST", "/providers", {
      body: {
        name: "X",
        config: {
          ...configFor(636),
          useTLS: true,
          startTLS: true,
          tlsCaCert: certificate,
        },
      },
    });
    expect(created.body.config).toMatchObject({
      useTLS: true,
      startTLS: false,
      tlsCaCert: certificate.trim(),
    });
  });
});

describe("deleting a directory", () => {
  it("is refused while people still sign in with it", async () => {
    const { s, id } = await withDirectory({ linkedUsers: { "ldap:1": 1 } });
    expect(id).toBe(1);
    expect((await s.request("DELETE", `/providers/${id}`)).status).toBe(409);
  });

  it("works when nobody uses it", async () => {
    const { s, id } = await withDirectory();
    expect((await s.request("DELETE", `/providers/${id}`)).status).toBe(200);
    expect(await s.mock.auth.loginMethods[0].describe!()).toEqual([]);
    for (const method of ["PUT", "DELETE"]) {
      expect((await s.request(method, `/providers/${id}`)).status).toBe(404);
    }
  });
});

describe("Test connection", () => {
  const test = (s: TestServer, body: unknown) =>
    s.request("POST", "/providers/test", { body });

  it("passes for a saved directory and for settings not saved yet", async () => {
    const { s, id } = await withDirectory();
    expect((await test(s, { id })).body).toEqual({ ok: true });
    expect((await test(s, { config: configFor(directory.port) })).body).toEqual(
      { ok: true },
    );
    // The bind account only: nobody's password is tried.
    expect(directory.binds.every((bind) => bind.dn === SERVICE.dn)).toBe(true);
  });

  it("says which part failed", async () => {
    server = await startServer();
    const stageWith = async (change: Record<string, unknown>) => {
      const { status, body } = await test(server!, {
        config: { ...configFor(directory.port), ...change },
      });
      expect(status).toBe(200);
      expect(body).toMatchObject({ ok: false, error: expect.any(String) });
      return body.stage;
    };
    expect(await stageWith({ port: 1 })).toBe("connect");
    expect(await stageWith({ startTLS: true })).toBe("tls");
    expect(await stageWith({ bindPassword: "wrong" })).toBe("bind");
    expect(await stageWith({ userSearchBase: "ou=x,dc=example" })).toBe(
      "search",
    );
    directory.entries.push(group("admins", BOB.dn));
    directory.behavior.failBase = {
      base: "ou=groups,dc=example,dc=com",
      code: 32,
    };
    expect(await stageWith({})).toBe("search");
  });

  it("puts a refused bind in words when the server sends none", async () => {
    server = await startServer();
    const { body } = await test(server, {
      config: { ...configFor(directory.port), bindPassword: "wrong" },
    });
    expect(body.error).toBe("Wrong name or password");
  });

  it("answers 404 for a directory that is gone", async () => {
    server = await startServer();
    expect((await test(server, { id: 9 })).status).toBe(404);
    expect((await test(server, { id: "1" })).status).toBe(404);
  });
});

describe("access", () => {
  it("needs ldap.manage for the settings", async () => {
    server = await startServer({ permissions: [] });
    for (const [method, path] of [
      ["GET", "/providers"],
      ["POST", "/providers"],
      ["POST", "/providers/test"],
      ["PUT", "/providers/1"],
      ["DELETE", "/providers/1"],
    ]) {
      expect((await server.request(method, path)).status).toBe(403);
    }
  });

  it("shows people only the directories they sign in with", async () => {
    const { s, id } = await withDirectory();
    await s.request("POST", "/providers", {
      body: { name: "Other", config: configFor(directory.port) },
    });
    const links = async (user: string) =>
      (await s.request("GET", "/links", { user })).body;
    expect(await links("admin")).toEqual({ providers: [] });
    await s.mock.ctx.auth.identities.link("admin", {
      provider: `ldap:${id}`,
      subject: "bob",
    });
    expect(await links("admin")).toEqual({
      providers: [{ id: String(id), label: "Corp LDAP" }],
    });
    expect((await s.request("GET", "/links", { user: "" })).status).toBe(401);
  });
});
