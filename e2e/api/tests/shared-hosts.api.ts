import { admin, signIn, unique, user, type Client } from "./helpers/client.ts";
import { makeHost, openTerminal } from "./helpers/hosts.ts";
import type { Socket } from "./helpers/socket.ts";

const PASSWORD = "E2e-Passw0rd!share";
const hopName = unique("hidden-hop");
const people: string[] = [];
let guest: Client;
let hop: any;
let shared: any;

async function account(name: string): Promise<Client> {
  const username = unique(name);
  await admin().post("/users/admin-create", { username, password: PASSWORD });
  people.push(username);
  return signIn(username, PASSWORD);
}

beforeAll(async () => {
  guest = await account("guest");
  const { userId } = await guest.get("/users/me");
  hop = await makeHost(user(), { name: hopName });
  shared = await makeHost(user(), {
    name: unique("behind"),
    shareSshAuth: true,
    jumpHosts: [{ hostId: hop.id }],
  });
  // The owner has been there, so the key of the jump host is known.
  await (await openTerminal(user(), shared)).close();
  await user().post(`/rbac/host/${shared.id}/share`, {
    targets: [{ type: "user", id: userId }],
    permissionLevel: "edit",
  });
}, 60_000);

afterAll(async () => {
  for (const host of [shared, hop])
    if (host) await user().call("DELETE", `/host/db/host/${host.id}`);
  for (const username of people)
    await admin().call("DELETE", "/users/delete-user", { body: { username } });
});

describe("a shared host behind a jump host the other person can't see", () => {
  it("opens a terminal", async () => {
    const terminal = await openTerminal(
      guest,
      await guest.get(`/host/db/host/${shared.id}`),
    );
    await terminal.close();
  });

  it("opens its files and containers", async () => {
    const { ip, port, username } = shared;
    const files = await guest.call("POST", "/plugin-api/file-manager/connect", {
      body: { sessionId: unique("fm"), hostId: shared.id, ip, port, username },
    });
    expect(files.status, JSON.stringify(files.json)).toBe(200);
    const docker = await guest.call("POST", "/plugin-api/docker/ssh/connect", {
      body: { sessionId: unique("docker"), hostId: shared.id },
    });
    expect(docker.status, JSON.stringify(docker.json)).toBe(200);
  });

  it("shows nothing about the jump host", async () => {
    const hosts = await guest.get("/host/db/host");
    expect(hosts.map((host: any) => host.id)).toEqual([shared.id]);
    expect(JSON.stringify(hosts)).not.toContain(hopName);
    const { status } = await guest.call("GET", `/host/db/host/${hop.id}`);
    expect([403, 404]).toContain(status);
  });

  it("does not take them to another address", async () => {
    const terminal = openTerminal(guest, { ...shared, ip: "192.0.2.10" });
    // The server goes by what is saved, never by what the browser sends.
    await (await terminal).close();
    const edit = await guest.call("PUT", `/host/db/host/${shared.id}`, {
      body: { ...shared, ip: "192.0.2.10" },
    });
    expect(edit.status).toBe(403);
  });

  it("says a login is missing when the owner shares none", async () => {
    await user().put(`/host/db/host/${shared.id}`, {
      ...shared,
      shareSshAuth: false,
    });
    const { ip, port, username } = shared;
    for (const [path, body] of [
      ["file-manager/connect", { ip, port, username }],
      ["docker/ssh/connect", {}],
    ] as const) {
      const { status, json } = await guest.call("POST", `/plugin-api/${path}`, {
        body: { sessionId: unique("none"), hostId: shared.id, ...body },
      });
      expect([path, status, JSON.stringify(json)]).toEqual([
        path,
        expect.toSatisfy((code: number) => code >= 400 && code < 500),
        expect.stringMatching(/login/),
      ]);
    }
  });
});

describe("an open session on a shared host", () => {
  const isOpen = async (terminal: Socket) => {
    const word = unique("still");
    terminal.send({ type: "input", data: `echo ${word}-$((40+2))\r` });
    await terminal.until("its output", () =>
      terminal.text.includes(`${word}-42`),
    );
  };
  const cutOff = (terminal: Socket) =>
    expect
      .poll(
        () =>
          terminal.closed ??
          terminal.messages.find((m) => m.type === "disconnected"),
        { timeout: 3_000 },
      )
      .toBeTruthy();

  async function openShared(owner: Client) {
    const host = await makeHost(owner, {
      name: unique("open"),
      shareSshAuth: true,
    });
    await (await openTerminal(owner, host)).close();
    await owner.post(`/rbac/host/${host.id}/share`, {
      targets: [{ type: "user", id: (await guest.get("/users/me")).userId }],
      permissionLevel: "connect",
    });
    return { host, terminal: await openTerminal(guest, host) };
  }

  it("ends with the share", async () => {
    const { host, terminal } = await openShared(user());
    await isOpen(terminal);
    const { accessList } = await user().get(`/rbac/host/${host.id}/access`);
    await user().delete(`/rbac/host/${host.id}/access/${accessList[0].id}`);
    await cutOff(terminal);
    await user().delete(`/host/db/host/${host.id}`);
  });

  it("goes on when a deleted owner's hosts move to someone else", async () => {
    const { host, terminal } = await openShared(await account("leaver"));
    await admin().delete("/users/delete-user", { username: people.pop() });
    await isOpen(terminal);
    await admin().delete(`/host/db/host/${host.id}`);
    await cutOff(terminal);
  });

  it("ends when a deleted owner's hosts go too", async () => {
    const { terminal } = await openShared(await account("leaver"));
    await admin().delete("/users/delete-user", {
      username: people.pop(),
      successorUserId: "none",
    });
    await cutOff(terminal);
  });
});
