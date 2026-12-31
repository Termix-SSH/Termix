// What the desktop app asks the server it is linked to.
import { crc32, deflateSync } from "node:zlib";
import { admin, other, unique, user } from "./helpers/client.ts";
import { target } from "./helpers/env.ts";
import { makeHost, openTerminal, sshHost } from "./helpers/hosts.ts";
import { closeHost, onHost } from "./helpers/ssh.ts";

const desktop = () => user().desktop();

afterAll(closeHost);

describe("logins for shared hosts", () => {
  it("sets and clears an own login for a host and a folder", async () => {
    const guest = other().desktop();
    const guestId = (await guest.get("/users/me")).userId;
    const folder = unique("own-login");
    const host = await makeHost(user(), { name: unique("in"), folder });
    const { json: own } = await guest.want(201, "POST", "/credentials", {
      body: {
        name: unique("mine"),
        authType: "password",
        username: target.user,
        password: target.password,
      },
    });
    await desktop().post("/rbac/folder/share", {
      folder,
      targets: [{ type: "user", id: guestId }],
      permissionLevel: "connect",
    });

    const forHost = `/rbac/host-access/${host.id}/auth/ssh`;
    const forFolder = "/rbac/folder-auth/ssh";
    for (const credentialId of [own.id, null]) {
      expect(await guest.put(forHost, { credentialId })).toEqual({
        success: true,
        protocol: "ssh",
        credentialId,
      });
      expect(await guest.get(forHost)).toMatchObject({ credentialId });
      await guest.put(forFolder, { folder, credentialId });
      expect(await guest.get(forFolder, { folder })).toMatchObject({
        credentialId,
      });
    }
    await guest.want(400, "PUT", forHost, { body: { credentialId: "x" } });
    await guest.want(400, "PUT", forFolder, { body: { credentialId: null } });
    await guest.want(404, "PUT", forFolder, {
      body: { folder, credentialId: 999_999 },
    });

    const access = `/rbac/host/${host.id}/access`;
    const { accessList } = await user().get(access);
    expect(accessList.length).toBe(1);
    await desktop().delete(`${access}/${accessList[0].id}`);
    expect((await user().get(access)).accessList).toEqual([]);
    await guest.delete(`/credentials/${own.id}`);
    await user().delete(`/host/db/host/${host.id}`);
  });

  it("finds people to share with, a page at a time", async () => {
    const page = await admin().desktop().get("/users/list", {
      limit: 2,
      offset: 0,
      search: "e2e",
      status: "active",
    });
    expect(page).toMatchObject({
      users: expect.any(Array),
      total: expect.any(Number),
    });
    expect(page.users.length).toBeLessThanOrEqual(2);
    expect(page.total).toBeGreaterThanOrEqual(page.users.length);
  });
});

describe("remote desktop", () => {
  const API = "/plugin-api/remote-desktop";

  it("reads connected, and gives a token for a typed address", async () => {
    expect(await desktop().get(`${API}/status`, { probe: 0 })).toMatchObject({
      enabled: true,
      guacd: { status: "connected" },
    });
    expect(
      await desktop().post(`${API}/token`, {
        type: "vnc",
        hostname: target.host,
        port: target.vncPort,
        password: "not used here",
      }),
    ).toMatchObject({ token: expect.any(String) });
    await desktop().want(400, "POST", `${API}/token`, { body: {} });
    await desktop().want(400, "POST", `${API}/token`, {
      body: { type: "x11", hostname: target.host },
    });
  });

  it("gives a token for a saved host that has it on", async () => {
    const host = await makeHost(user(), { name: unique("vnc") });
    const connect = `${API}/connect-host/${host.id}`;
    await desktop().want(400, "POST", connect, { body: { protocol: "vnc" } });
    await desktop().put(`/plugins/remote-desktop/settings/host/${host.id}`, {
      enableVnc: true,
      vncPort: target.vncPort,
    });
    expect(
      await desktop().get(`${API}/status`, {
        probe: 0,
        hostId: host.id,
        protocol: "vnc",
      }),
    ).toMatchObject({ enabled: true, guacd: { status: "connected" } });
    const answer = await desktop().post(connect, { protocol: "vnc" });
    expect(answer).toMatchObject({
      token: expect.any(String),
      termixConnectId: expect.any(String),
    });
    // Nobody opened the display yet.
    expect(
      await desktop().get(`${API}/connection/${answer.termixConnectId}`),
    ).toEqual({ guacamoleConnectionId: null });
    const refused = await other().call("POST", connect, {
      body: { protocol: "vnc" },
    });
    expect([403, 404]).toContain(refused.status);
    await user().delete(`/host/db/host/${host.id}`);
  });
});

/** A small gray PNG. */
function png(side = 4): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.writeUInt8(8, 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(side, 128)]);
  const rows = Buffer.concat(Array.from({ length: side }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("a pasted image", () => {
  const PATH = "/plugin-api/ssh-terminal/image-upload";

  function form(instanceId: string, bytes: Buffer): FormData {
    const data = new FormData();
    data.append("image", new Blob([new Uint8Array(bytes)]), "paste.png");
    data.append("instanceId", instanceId);
    data.append("source", "clipboard");
    data.append("clientUploadTimestamp", new Date().toISOString());
    return data;
  }

  it("lands on the host the terminal is on", async () => {
    const host = await sshHost();
    const instanceId = unique("tab");
    // No terminal, so no host to put it on.
    await user().want(503, "POST", PATH, { body: form(instanceId, png()) });
    const terminal = await openTerminal(user(), { ...host, instanceId });
    const { json } = await user().want(200, "POST", PATH, {
      body: form(instanceId, png()),
    });
    expect(json.shellPath).toMatch(/^\//);
    expect(await onHost(`head -c 4 '${json.shellPath}' | od -An -tx1`)).toBe(
      "89 50 4e 47",
    );
    await onHost(`rm -f '${json.shellPath}'`);
    await user().want(400, "POST", PATH, {
      body: form(instanceId, Buffer.from("not an image")),
    });
    const empty = new FormData();
    empty.append("instanceId", instanceId);
    await user().want(400, "POST", PATH, { body: empty });
    terminal.send({ type: "disconnect" });
    await terminal.close();
  });
});
