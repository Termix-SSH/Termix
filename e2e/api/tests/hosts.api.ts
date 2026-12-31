import { other, unique, user } from "./helpers/client.ts";
import { target } from "./helpers/env.ts";
import { makeHost, phoneHost, sshHost } from "./helpers/hosts.ts";

const HOSTS = "/host/db/host";
const drop = (id: number) => user().delete(`${HOSTS}/${id}`);

describe("hosts", () => {
  it("saves, reads back, lists, changes and deletes one", async () => {
    const name = unique("host");
    const saved = await user().post(
      HOSTS,
      phoneHost({ name, tags: ["one", "two"], notes: "line", pin: true }),
    );
    expect(saved.id).toEqual(expect.any(Number));
    const read = await user().get(`${HOSTS}/${saved.id}`);
    expect(read).toMatchObject({
      id: saved.id,
      name,
      ip: target.host,
      port: target.port,
      username: target.user,
      authType: "password",
      tags: ["one", "two"],
      pin: true,
      notes: "line",
      pluginSettings: expect.any(Object),
    });
    expect(JSON.stringify(read)).not.toContain(target.password);

    const list = await user().get(HOSTS);
    const listed = (list.hosts ?? list).find((host) => host.id === saved.id);
    expect(listed).toMatchObject({ name, enableSsh: true });
    expect(JSON.stringify(list)).not.toContain(target.password);

    // The app leaves the password out when it was not changed.
    const unchanged = phoneHost({ name, notes: "new", password: undefined });
    await user().put(`${HOSTS}/${saved.id}`, unchanged);
    expect((await user().get(`${HOSTS}/${saved.id}`)).notes).toBe("new");
    expect(
      await user().get(`${HOSTS}/${saved.id}/password`, { field: "password" }),
    ).toEqual({ value: target.password });

    await drop(saved.id);
    await user().want(404, "GET", `${HOSTS}/${saved.id}`);
    // Same answer as for a host that is not yours.
    await user().want(403, "PUT", `${HOSTS}/${saved.id}`, { body: unchanged });
  });

  it("refuses bad hosts and other people's hosts", async () => {
    const answer = await user().want(400, "POST", HOSTS, { body: {} });
    expect(answer.json.error).toEqual(expect.any(String));
    const host = await makeHost(user(), { name: unique("mine") });
    for (const path of ["", "/password?field=password", "/export"]) {
      const seen = await other().call("GET", `${HOSTS}/${host.id}${path}`);
      expect([403, 404]).toContain(seen.status);
    }
    await drop(host.id);
  });

  it("takes a key file the way the app uploads one", async () => {
    const pair = await user().post("/credentials/generate-key-pair", {
      keyType: "ssh-ed25519",
    });
    const form = new FormData();
    form.append("key", new Blob([pair.privateKey]), "uploaded");
    form.append(
      "data",
      JSON.stringify(
        phoneHost({
          name: unique("key"),
          authType: "key",
          password: null,
          keyType: "auto",
        }),
      ),
    );
    const { json } = await user().want(200, "POST", HOSTS, { body: form });
    const read = await user().get(`${HOSTS}/${json.id}`);
    expect(read.authType).toBe("key");
    const saved = await user().get(`${HOSTS}/${json.id}/password`, {
      field: "key",
    });
    expect(saved.value.trim()).toBe(pair.privateKey.trim());
    await drop(json.id);
  });

  it("saves the settings each feature adds to a host", async () => {
    const host = await makeHost(user(), { name: unique("settings") });
    const wants: Record<string, Record<string, unknown>> = {
      "ssh-terminal": { enableTerminal: true },
      "file-manager": { enableFileManager: false },
      docker: { enableDocker: false },
      tunnels: { enableTunnel: false },
      "wake-on-lan": { macAddress: "02:00:00:00:00:01" },
    };
    for (const [id, values] of Object.entries(wants))
      await user().put(`/plugins/${id}/settings/host/${host.id}`, values);
    const { pluginSettings } = await user().get(`${HOSTS}/${host.id}`);
    expect(pluginSettings).toMatchObject(wants);
    const bad = await user().want(
      400,
      "PUT",
      `/plugins/wake-on-lan/settings/host/${host.id}`,
      { body: { macAddress: "not a mac" } },
    );
    expect(bad.json.errors ?? bad.json.error).toBeTruthy();
    await drop(host.id);
    await user().want(403, "PUT", `/plugins/docker/settings/host/${host.id}`, {
      body: { enableDocker: true },
    });
  });

  it("wakes a host with an address, and says when there is none", async () => {
    const host = await makeHost(user(), { name: unique("wake") });
    const path = `/plugin-api/wake-on-lan/host/${host.id}/wake`;
    await user().want(400, "POST", path);
    await user().put(`/plugins/wake-on-lan/settings/host/${host.id}`, {
      macAddress: "02:00:00:00:00:01",
    });
    expect((await user().want(202, "POST", path)).json).toEqual({
      success: true,
    });
    await drop(host.id);
  });

  it("imports, moves and changes many at once", async () => {
    const name = unique("bulk");
    const result = await user().post("/host/bulk-import", {
      hosts: [
        phoneHost({ name: `${name}-a`, ip: "192.0.2.1" }),
        phoneHost({ name: `${name}-b`, ip: "192.0.2.2" }),
        { name: `${name}-bad` },
      ],
    });
    expect(result).toMatchObject({
      message: expect.any(String),
      success: 2,
      failed: 1,
      errors: [expect.any(String)],
    });
    await user().want(400, "POST", "/host/bulk-import", { body: {} });
    const mine = async () =>
      (await user().get(HOSTS)).filter((host) => host.name.startsWith(name));
    const ids = (await mine()).map((host) => host.id);
    expect(ids.length).toBe(2);

    await user().patch("/host/bulk-update", {
      hostIds: ids,
      updates: { pin: true, folder: name },
    });
    for (const host of await mine())
      expect(host).toMatchObject({ pin: true, folder: name });
    await user().want(400, "PATCH", "/host/bulk-update", { body: {} });

    await user().put("/host/reorder", {
      positions: ids.map((id, index) => ({
        id,
        sortOrder: ids.length - index,
        folder: name,
      })),
    });
    await user().want(400, "PUT", "/host/reorder", { body: {} });
    const removed = await user().delete(`/host/folders/${name}/hosts`);
    expect(removed.deletedCount).toBe(2);
    expect(await mine()).toEqual([]);
  });

  it("exports a host", async () => {
    const host = await sshHost();
    expect(await user().get(`${HOSTS}/${host.id}/export`)).toMatchObject({
      name: host.name,
      ip: target.host,
      username: target.user,
    });
  });
});

describe("host folders", () => {
  it("colors, renames and empties one", async () => {
    const folder = unique("folder");
    const host = await makeHost(user(), { name: unique("in"), folder });
    await user().put("/host/folders/metadata", {
      name: folder,
      color: "#ff0000",
      icon: "Server",
    });
    expect(await user().get("/host/folders")).toContainEqual(
      expect.objectContaining({
        name: folder,
        color: "#ff0000",
        icon: "Server",
      }),
    );
    await user().put("/host/folders/rename", {
      oldName: folder,
      newName: `${folder}-2`,
    });
    expect((await user().get(`${HOSTS}/${host.id}`)).folder).toBe(
      `${folder}-2`,
    );
    await user().want(400, "PUT", "/host/folders/rename", { body: {} });
    await user().want(400, "PUT", "/host/folders/metadata", { body: {} });
    await user().delete(`/host/folders/${folder}-2/hosts`);
    await user().want(404, "GET", `${HOSTS}/${host.id}`);
  });
});

describe("credentials", () => {
  const PATH = "/credentials";
  const credential = (extra: object = {}) => ({
    name: unique("cred"),
    description: "",
    folder: "",
    tags: [],
    authType: "password",
    username: target.user,
    password: target.password,
    ...extra,
  });

  it("saves, reads back, changes and deletes one", async () => {
    const folder = unique("cf");
    const body = credential({ folder, description: "first" });
    const { id } = (await user().want(201, "POST", PATH, { body })).json;
    const list = await user().get(PATH);
    expect(list).toContainEqual(
      expect.objectContaining({ id, name: body.name, authType: "password" }),
    );
    expect(JSON.stringify(list)).not.toContain(target.password);
    expect(await user().get(`${PATH}/${id}`)).toMatchObject({
      name: body.name,
      username: target.user,
      folder,
    });
    expect(await user().get(`${PATH}/folders`)).toContain(folder);
    await user().put(`${PATH}/folders/rename`, {
      oldName: folder,
      newName: `${folder}-2`,
    });
    await user().put(`${PATH}/${id}`, {
      ...body,
      folder: `${folder}-2`,
      description: "second",
    });
    expect(await user().get(`${PATH}/${id}`)).toMatchObject({
      description: "second",
      folder: `${folder}-2`,
    });
    await other().want(404, "GET", `${PATH}/${id}`);
    await user().delete(`${PATH}/${id}`);
    await user().want(404, "GET", `${PATH}/${id}`);
    await user().want(404, "DELETE", `${PATH}/${id}`);
    await user().want(400, "POST", PATH, { body: {} });
  });

  it("signs a host in, and lists the hosts that use it", async () => {
    const { json: made } = await user().want(201, "POST", PATH, {
      body: credential(),
    });
    const host = await makeHost(user(), {
      name: unique("uses"),
      authType: "credential",
      password: null,
      credentialId: made.id,
    });
    expect(host).toMatchObject({
      authType: "credential",
      credentialId: made.id,
    });
    expect(await user().get(`${PATH}/${made.id}/hosts`)).toContainEqual(
      expect.objectContaining({ id: host.id }),
    );
    await drop(host.id);
    await user().delete(`${PATH}/${made.id}`);
  });

  it("makes and reads keys of every kind the app offers", async () => {
    for (const [keyType, keySize] of [
      ["ssh-ed25519", undefined],
      ["ssh-rsa", 2048],
      ["ecdsa-sha2-nistp256", undefined],
    ] as const) {
      const pair = await user().post(`${PATH}/generate-key-pair`, {
        keyType,
        keySize,
        passphrase: "",
      });
      expect(pair).toMatchObject({
        privateKey: expect.any(String),
        publicKey: expect.stringContaining(keyType),
      });
      const { privateKey, publicKey } = pair;
      const derived = await user().post(`${PATH}/generate-public-key`, {
        privateKey,
      });
      expect(derived.publicKey.split(" ")[1]).toBe(publicKey.split(" ")[1]);
    }
    for (const route of ["generate-key-pair", "generate-public-key"])
      await user().want(400, "POST", `${PATH}/${route}`, { body: {} });
  });
});

describe("access to a host", () => {
  it("shares with a user, changes the level, and takes it back", async () => {
    const guest = other();
    const guestId = (await guest.get("/users/me")).userId;
    const host = await makeHost(user(), { name: unique("shared") });
    const path = `/rbac/host/${host.id}`;
    expect(await user().get(`${path}/access`)).toMatchObject({
      accessList: [],
      isOwner: true,
    });
    const answer = await user().post(`${path}/share`, {
      targets: [{ type: "user", id: guestId }],
      permissionLevel: "connect",
      durationHours: 1,
    });
    expect(answer).toMatchObject({
      success: true,
      expiresAt: expect.any(String),
      results: [expect.any(Object)],
    });
    const [entry] = (await user().get(`${path}/access`)).accessList;
    expect(entry).toMatchObject({
      id: expect.any(Number),
      targetType: "user",
      userId: guestId,
      username: expect.any(String),
      permissionLevel: "connect",
      expiresAt: expect.any(String),
    });
    const desktop = guest.desktop();
    const { sharedHosts } = await desktop.get("/rbac/shared-hosts");
    expect(sharedHosts).toContainEqual(
      expect.objectContaining({ id: host.id }),
    );
    const list = await guest.get(HOSTS);
    expect(list.find((shared) => shared.id === host.id)).toBeTruthy();
    const seen = await guest.call(
      "GET",
      `${HOSTS}/${host.id}/password?field=password`,
    );
    expect([403, 404]).toContain(seen.status);

    expect(
      await desktop.get(`/rbac/host-access/${host.id}/auth/ssh`),
    ).toMatchObject({ protocol: "ssh", credentialId: null });

    await user().patch(`${path}/access/${entry.id}`, {
      permissionLevel: "view",
    });
    expect(
      (await user().get(`${path}/access`)).accessList[0].permissionLevel,
    ).toBe("view");
    await user().delete(`${path}/access/${entry.id}`);
    const gone = await guest.call("GET", `${HOSTS}/${host.id}`);
    expect([403, 404]).toContain(gone.status);
    await user().want(400, "POST", `${path}/share`, { body: {} });
    await guest.want(403, "GET", `${path}/access`);
    await drop(host.id);
  });

  it("shares a folder from the desktop app", async () => {
    const guestId = (await other().get("/users/me")).userId;
    const folder = unique("shared");
    const host = await makeHost(user(), { name: unique("in"), folder });
    const answer = await user()
      .desktop()
      .post("/rbac/folder/share", {
        folder,
        targets: [{ type: "user", id: guestId }],
        permissionLevel: "view",
      });
    expect(answer).toMatchObject({
      success: true,
      hostsShared: 1,
      hostsTotal: 1,
      hostResults: [expect.any(Object)],
    });
    expect((await other().get(HOSTS)).some((h) => h.id === host.id)).toBe(true);
    expect(
      await user().desktop().get("/rbac/folder-auth/ssh", { folder }),
    ).toMatchObject({ credentialId: null });
    await drop(host.id);
  });

  it("lists the roles", async () => {
    const { roles } = await user().get("/rbac/roles");
    expect(roles).toContainEqual(
      expect.objectContaining({
        id: expect.any(Number),
        name: expect.any(String),
        displayName: expect.any(String),
      }),
    );
  });
});
