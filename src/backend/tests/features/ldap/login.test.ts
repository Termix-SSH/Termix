import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../../features/ldap/login.js";
import { startDirectory, type FakeDirectory } from "./fake-directory.js";
import {
  BOB,
  configFor,
  group,
  SERVICE,
  startServer,
  type TestServer,
} from "./helpers.js";

const linked = vi.hoisted(() => new Set<string>());
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserAuthRepository: () => ({
    findIdentity: async (provider: string, subject: string) =>
      linked.has(`${provider}|${subject}`) ? { userId: "u1" } : null,
  }),
}));

const REFUSED = { status: 401, message: "Invalid username or password" };

let directory: FakeDirectory;
let server: TestServer | null = null;

beforeEach(async () => {
  linked.clear();
  directory = await startDirectory({
    entries: [SERVICE, { ...BOB, attrs: { ...BOB.attrs } }],
  });
});

afterEach(async () => {
  await server?.close();
  server = null;
  await directory.close();
});

async function withDirectory(
  config: Record<string, unknown> = {},
  options: Parameters<typeof startServer>[0] = {},
) {
  server = await startServer(options);
  const created = await server.request("POST", "/providers", {
    body: {
      name: "Corp LDAP",
      config: { ...configFor(directory.port), ...config },
    },
  });
  expect(created.status).toBe(201);
  return { s: server, id: created.body.id as number };
}

const bindNames = () => directory.binds.map((bind) => bind.dn);

describe("LDAP sign-in", () => {
  it("binds as the service, then as the user, and returns the identity", async () => {
    directory.entries.push(group("admins", BOB.dn));
    const { s, id } = await withDirectory();
    expect(
      await s.signIn(id, {
        username: "bob",
        password: "hunter2",
        rememberMe: true,
      }),
    ).toEqual({
      kind: "external",
      provider: `ldap:${id}`,
      subject: "bob",
      email: "bob@example.com",
      name: "bob",
      isAdmin: true,
      allowedUsers: "@example.com",
      legacy: { identifier: `ldap:${id}:bob`, providerRowId: id },
      rememberMe: true,
      rateLimitKey: `${id}:bob`,
    });
    expect(bindNames()).toEqual([SERVICE.dn, BOB.dn]);
  });

  it.each([
    "CN=Bob,OU=Первый Департамент,ou=people,DC=example,DC=com",
    String.raw`CN=Bob\, Builder,OU=Отдел,ou=people,DC=example,DC=com`,
    String.raw`CN=Bob\5cBuilder,ou=people,DC=example,DC=com`,
  ])("binds with the DN exactly as the directory sent it: %s", async (dn) => {
    directory.entries[1].dn = dn;
    const { s, id } = await withDirectory();
    expect(
      await s.signIn(id, { username: "bob", password: "hunter2" }),
    ).toMatchObject({ subject: "bob" });
    expect(bindNames()).toEqual([SERVICE.dn, dn]);
    await expect(
      s.signIn(id, { username: "bob", password: "wrong" }),
    ).rejects.toMatchObject(REFUSED);
  });

  it("searches a base with letters outside ASCII", async () => {
    directory.entries[1].dn = "uid=bob,OU=Zespół,DC=example,DC=com";
    const { s, id } = await withDirectory({
      userSearchBase: "OU=Zespół,DC=example,DC=com",
    });
    await expect(
      s.signIn(id, { username: "bob", password: "hunter2" }),
    ).resolves.toMatchObject({ subject: "bob" });
  });

  it("refuses a wrong password and an unknown user the same way", async () => {
    const { s, id } = await withDirectory();
    await expect(
      s.signIn(id, { username: "bob", password: "nope" }),
    ).rejects.toMatchObject(REFUSED);
    await expect(
      s.signIn(id, { username: "mallory", password: "nope" }),
    ).rejects.toMatchObject(REFUSED);
    // Both cost one bind of their own, so neither answers faster.
    expect(directory.binds).toHaveLength(4);
    expect(s.mock.auth.loginFailures.get(`10.0.0.1|${id}:bob`)).toBe(1);
    expect(s.mock.auth.loginFailures.get(`10.0.0.1|${id}:mallory`)).toBe(1);
  });

  it("takes the same least time for both", async () => {
    refusal.minMs = 200;
    try {
      const { s, id } = await withDirectory();
      for (const username of ["bob", "mallory"]) {
        const started = Date.now();
        await expect(
          s.signIn(id, { username, password: "nope" }),
        ).rejects.toMatchObject(REFUSED);
        expect(Date.now() - started).toBeGreaterThanOrEqual(195);
      }
    } finally {
      refusal.minMs = 0;
    }
  });

  it.each([
    ["no username", { username: "", password: "hunter2" }],
    ["only spaces", { username: "  ", password: "hunter2" }],
    ["no password", { username: "bob" }],
    ["an empty password", { username: "bob", password: "" }],
    ["a password that is not text", { username: "bob", password: ["x"] }],
  ])("refuses %s before it talks to the directory", async (_label, body) => {
    const { s, id } = await withDirectory();
    await expect(s.signIn(id, body)).rejects.toMatchObject({ status: 400 });
    expect(directory.connections).toBe(0);
  });

  it("refuses very long names and passwords without a bind", async () => {
    const { s, id } = await withDirectory();
    await expect(
      s.signIn(id, { username: "b".repeat(300), password: "x" }),
    ).rejects.toMatchObject(REFUSED);
    await expect(
      s.signIn(id, { username: "bob", password: "x".repeat(2000) }),
    ).rejects.toMatchObject(REFUSED);
    expect(directory.connections).toBe(0);
  });

  it("locks out after too many failures, however the name is written", async () => {
    const { s, id } = await withDirectory({}, { loginAttemptLimit: 3 });
    for (const username of ["bob", "BOB", "bo\u00adb"]) {
      await expect(
        s.signIn(id, { username, password: "nope" }),
      ).rejects.toMatchObject(REFUSED);
    }
    await expect(
      s.signIn(id, { username: "Bob", password: "hunter2" }),
    ).rejects.toMatchObject({ status: 429, remainingTime: expect.anything() });
  });

  it("counts tries sent at the same moment", async () => {
    const { s, id } = await withDirectory({}, { loginAttemptLimit: 3 });
    const tries = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        s.signIn(id, { username: "bob", password: "nope" }),
      ),
    );
    const statuses = tries.map(
      (each) => each.status === "rejected" && each.reason.status,
    );
    expect(statuses.filter((status) => status === 401)).toHaveLength(3);
    expect(statuses.filter((status) => status === 429)).toHaveLength(7);
  });

  it("does not count a right password or a directory that is down", async () => {
    const { s, id } = await withDirectory({}, { loginAttemptLimit: 1 });
    await s.signIn(id, { username: "bob", password: "hunter2" });
    await s.signIn(id, { username: "bob", password: "hunter2" });
    await directory.close();
    for (let i = 0; i < 2; i++) {
      await expect(
        s.signIn(id, { username: "bob", password: "hunter2" }),
      ).rejects.toMatchObject({ status: 503 });
    }
  });

  it.each([
    ["bob)(uid=*", String.raw`(uid=bob\29\28uid=\2a)`],
    ["*", String.raw`(uid=\2a)`],
    ["b*b", String.raw`(uid=b\2ab)`],
    ["bob\\", String.raw`(uid=bob\5c)`],
    ["bob\0", String.raw`(uid=bob\00)`],
    ["$'x$`$&", "(uid=$'x$`$&)"],
    ["{{username}}", "(uid={{username}})"],
  ])("sends %j as a value, never as filter text", async (username, filter) => {
    const { s, id } = await withDirectory();
    await expect(
      s.signIn(id, { username, password: "hunter2" }),
    ).rejects.toMatchObject(REFUSED);
    expect(directory.filters).toEqual([filter]);
  });

  it("refuses a filter that matches more than one entry", async () => {
    directory.entries.push({
      ...BOB,
      dn: "uid=bob,ou=old,ou=people,dc=example,dc=com",
    });
    const { s, id } = await withDirectory();
    await expect(
      s.signIn(id, { username: "bob", password: "hunter2" }),
    ).rejects.toMatchObject(REFUSED);
  });

  it("trims the username the person typed", async () => {
    const { s, id } = await withDirectory();
    await expect(
      s.signIn(id, { username: " bob ", password: "hunter2" }),
    ).resolves.toMatchObject({ subject: "bob" });
  });

  it("refuses a disabled or unknown directory", async () => {
    const { s, id } = await withDirectory();
    await s.request("PUT", `/providers/${id}`, { body: { enabled: false } });
    for (const instance of [id, 999]) {
      await expect(
        s.signIn(instance, { username: "bob", password: "hunter2" }),
      ).rejects.toMatchObject({ status: 404 });
    }
    await expect(
      s.signIn(null, { username: "bob", password: "hunter2" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(await s.mock.auth.loginMethods[0].describe!()).toEqual([
      { id: String(id), label: "Corp LDAP", enabled: false, type: "ldap" },
    ]);
  });

  it("tells the sign-in page which fields to draw", async () => {
    const { s } = await withDirectory();
    expect(s.mock.auth.loginMethods[0]).toMatchObject({
      id: "ldap",
      kind: "form",
      external: true,
      fields: [
        { name: "username", type: "text", autocomplete: "username" },
        {
          name: "password",
          type: "password",
          autocomplete: "current-password",
        },
      ],
    });
  });

  it.each(["bind", "search"] as const)(
    "says nothing about the directory when it drops the %s",
    async (dropOn) => {
      const { s, id } = await withDirectory();
      directory.behavior.dropOn = dropOn;
      await expect(
        s.signIn(id, { username: "bob", password: "hunter2" }),
      ).rejects.toMatchObject({
        status: 503,
        message: "The directory could not be reached",
      });
      // Not the person's fault, so it is not a failed try.
      expect(s.mock.auth.loginFailures.size).toBe(0);
    },
  );

  it("does not count a wrong service password against the person", async () => {
    const { s, id } = await withDirectory({ bindPassword: "old" });
    await expect(
      s.signIn(id, { username: "bob", password: "hunter2" }),
    ).rejects.toMatchObject({ status: 503 });
    expect(s.mock.auth.loginFailures.size).toBe(0);
  });
});

describe("the name an account is linked under", () => {
  it("is the username attribute", async () => {
    const { s, id } = await withDirectory({ usernameAttribute: "mail" });
    expect(
      await s.signIn(id, { username: "bob", password: "hunter2" }),
    ).toMatchObject({ subject: "bob@example.com" });
  });

  it("is the typed name when the user has no such attribute", async () => {
    const { s, id } = await withDirectory({ usernameAttribute: "nope" });
    expect(
      await s.signIn(id, { username: "bob", password: "hunter2" }),
    ).toMatchObject({ subject: "bob" });
  });

  it("finds an attribute the server spells differently", async () => {
    directory.entries[1].attrs = { uid: "bob", sAMAccountName: "BobB" };
    const { s, id } = await withDirectory({
      usernameAttribute: "samaccountname",
      allowedUsers: "",
    });
    const body = { username: "bob", password: "hunter2" };
    expect(await s.signIn(id, body)).toMatchObject({ subject: "BobB" });
    // 26.12 linked this account to the typed name.
    linked.add(`ldap:${id}|bob`);
    expect(await s.signIn(id, body)).toMatchObject({ subject: "bob" });
  });
});

describe("admin group and roles", () => {
  const body = { username: "bob", password: "hunter2" };

  it.each([
    ["admins", "admins"],
    ["Admins", "admins"],
    ["CN=Admins, OU=Groups, DC=example,DC=com", "admins"],
  ])("makes a member of %s an admin", async (adminGroup, cn) => {
    directory.entries.push(group(cn, BOB.dn));
    const { s, id } = await withDirectory({ adminGroup });
    expect(await s.signIn(id, body)).toMatchObject({ isAdmin: true });
  });

  it("is not an admin when the directory says so", async () => {
    directory.entries.push(group("admins", "uid=eve,ou=people"));
    directory.entries.push(group("staff", BOB.dn));
    const { s, id } = await withDirectory();
    expect(await s.signIn(id, body)).toMatchObject({ isAdmin: false });
  });

  it("leaves admin and mapped roles alone when the lookup fails", async () => {
    const { s, id } = await withDirectory({ roleMap: "admins:ops" });
    directory.behavior.failBase = {
      base: "ou=groups,dc=example,dc=com",
      code: 32,
    };
    const identity = (await s.signIn(id, body)) as { isAdmin?: boolean };
    expect(identity.isAdmin).toBeUndefined();
    expect(identity).toMatchObject({ roles: { desired: [], managed: [] } });
  });

  it("does not look at groups when nothing uses them", async () => {
    const { s, id } = await withDirectory({ adminGroup: "" });
    const identity = await s.signIn(id, body);
    expect(directory.filters).toEqual(["(uid=bob)"]);
    expect((identity as { isAdmin?: boolean }).isAdmin).toBeUndefined();
    expect(identity).not.toHaveProperty("roles");
  });

  it("escapes the DN in the group filter", async () => {
    const dn = "cn=Bob (IT) *,ou=people,dc=example,dc=com";
    directory.entries[1].dn = dn;
    directory.entries.push(group("admins", dn));
    const { s, id } = await withDirectory();
    expect(await s.signIn(id, body)).toMatchObject({ isAdmin: true });
    expect(directory.filters[1]).toBe(
      String.raw`(member=cn=Bob \28IT\29 \2a,ou=people,dc=example,dc=com)`,
    );
  });

  it("asks Active Directory for nested groups", async () => {
    directory.entries.push(group("admins", BOB.dn));
    const { s, id } = await withDirectory({
      groupFilter: "(member:1.2.840.113556.1.4.1941:={{dn}})",
    });
    expect(await s.signIn(id, body)).toMatchObject({ isAdmin: true });
    expect(directory.filters[1]).toContain("1.2.840.113556.1.4.1941");
  });

  it("gives default roles and roles mapped from the user's groups", async () => {
    directory.entries.push(group("admins", BOB.dn));
    const { s, id } = await withDirectory({
      defaultRoles: "support",
      roleMap: "admins:ops\nCN=Devs, OU=Groups, DC=example, DC=com:dev",
    });
    expect(await s.signIn(id, body)).toMatchObject({
      roles: { desired: ["support", "ops"], managed: ["ops", "dev"] },
    });
  });
});
