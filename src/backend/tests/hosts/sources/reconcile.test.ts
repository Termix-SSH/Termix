import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { machine, setUp, USER } from "./support.js";
import type { SourceClaim } from "../../../hosts/sources/types.js";
import type { PluginHostRecord } from "../../../plugins/sdk/backend.js";

let t: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  t = await setUp();
});
afterEach(async () => {
  expect(t.errors).toEqual([]);
  await t.adapter.close();
});

const counts = (values: object) => expect.objectContaining(values);

describe("importing", () => {
  it("uses the login a machine offers, for new hosts only", async () => {
    const source = await t.addSource({
      authType: "tailscale",
      username: "ops",
    });
    await t.sync(source, [
      machine("1", { login: "opkssh" }),
      machine("2", { login: "opkssh", username: "admin" }),
      machine("3"),
    ]);
    expect(await t.fake.all()).toMatchObject([
      { authType: "opkssh", username: "ops", credentialId: null, port: 22 },
      { authType: "opkssh", username: "admin" },
      { authType: "tailscale", username: "ops" },
    ]);
    const [host] = await t.fake.all();
    await t.fake.edit(host.id, { authType: "password", username: "me" });
    await t.sync(source, [machine("1", { login: "opkssh", name: "new" })]);
    expect((await t.fake.all())[0]).toMatchObject({
      name: "new",
      authType: "password",
      username: "me",
    });
  });

  it("adds an optional machine only when it is picked", async () => {
    const source = await t.addSource();
    const phone = machine("9", { optional: true });
    expect(await t.sync(source, [machine("1"), phone])).toEqual(
      counts({ created: 1, notAdded: 0 }),
    );
    expect(
      await t.sync(source, [machine("1"), phone], { picks: ["9"] }),
    ).toEqual(counts({ created: 1 }));
    expect(await t.sync(source, [machine("1"), phone])).toEqual(
      counts({ created: 0, unchanged: 2 }),
    );
  });

  it("adds the picked machines and leaves the others out for good", async () => {
    const source = await t.addSource();
    const list = [machine("1"), machine("2"), machine("3")];
    expect(await t.sync(source, list, { picks: ["1", "3"] })).toEqual(
      counts({ created: 2, failed: 0 }),
    );
    expect((await t.fake.all()).map((host) => host.name)).toEqual([
      "m-1",
      "m-3",
    ]);
    // Keep in sync adds new machines, not the one that was not picked.
    expect(await t.sync(source, [...list, machine("4")])).toEqual(
      counts({ created: 1, unchanged: 2 }),
    );
    expect(await t.fake.byName("m-2")).toBeUndefined();
    // Picking it later adds it after all.
    await t.sync(source, list, { picks: ["2"] });
    expect(await t.fake.byName("m-2")).toBeDefined();
  });

  it("gives a new host the source's folder, tags and login", async () => {
    await t.adapter.exec(`
      INSERT INTO ssh_credentials (id, user_id, name, auth_type, username)
      VALUES (7, 'user-1', 'key', 'key', 'root');
    `);
    const source = await t.addSource({
      authType: "credential",
      credentialId: 7,
      folder: "Servers",
    });
    await t.sync(source, [
      machine("1", { tags: ["fake", "a,b"] }),
      machine("2", { username: "admin" }),
    ]);
    const [one, two] = await t.fake.all();
    expect(one).toMatchObject({
      ip: "10.0.0.1",
      port: 22,
      folder: "Servers",
      tags: "fake,a b",
      authType: "credential",
      credentialId: 7,
      username: "",
    });
    expect(two).toMatchObject({
      username: "admin",
      overrideCredentialUsername: true,
    });
  });

  it("uses the type's own default login name, below the source's", async () => {
    const type = { defaultUsername: "ec2-user" };
    const list = [machine("1")];
    await t.sync(await t.addSource(), list, { type });
    expect(await t.fake.byName("m-1")).toMatchObject({ username: "ec2-user" });
    const named = await t.addSource({ username: "ops" });
    await t.sync(named, [machine("2")], { type });
    expect(await t.fake.byName("m-2")).toMatchObject({ username: "ops" });
  });

  it("asks for the login once the credential is gone", async () => {
    const source = await t.addSource({ authType: "credential" });
    await t.sync(source, [machine("1")]);
    expect((await t.fake.all())[0]).toMatchObject({
      authType: "none",
      credentialId: null,
      username: "root",
    });
  });

  it("makes a Windows machine a remote desktop host", async () => {
    const source = await t.addSource({ username: "root" });
    await t.sync(source, [machine("1", { system: "windows" })]);
    const [host] = await t.fake.all();
    expect(host).toMatchObject({
      connectionType: "rdp",
      port: 3389,
      enableSsh: false,
      username: "",
    });
    expect(t.fake.settings.get(host.id)).toEqual({
      "remote-desktop": { enableRdp: true, rdpPort: 3389 },
    });
  });

  it("waits for an address before it adds a picked machine", async () => {
    const source = await t.addSource({ keepInSync: false });
    const off = machine("1", { addresses: [] });
    expect(await t.sync(source, [off], { picks: ["1"] })).toEqual(
      counts({ created: 0, waiting: 1 }),
    );
    expect(await t.sync(source, [off])).toEqual(counts({ waiting: 1 }));
    expect(await t.sync(source, [machine("1")])).toEqual(
      counts({ created: 1 }),
    );
  });

  it("does not add new machines without Keep in sync", async () => {
    const source = await t.addSource({ keepInSync: false });
    await t.sync(source, [machine("1")], { picks: ["1"] });
    expect(
      await t.sync(source, [machine("1", { name: "new-name" }), machine("2")]),
    ).toEqual(counts({ updated: 1, created: 0, notAdded: 1 }));
  });
});

describe("matching", () => {
  it("follows a rename and a new address without a second host", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1")]);
    const [before] = await t.fake.all();
    const renamed = machine("1", { name: "db", addresses: ["10.0.0.99"] });
    expect(await t.sync(source, [renamed])).toEqual(
      counts({ updated: 1, created: 0 }),
    );
    const after = await t.fake.all();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      id: before.id,
      name: "db",
      ip: "10.0.0.99",
    });
  });

  it("keeps the address while the machine is off", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1")]);
    await t.sync(source, [machine("1", { addresses: [], state: "stopped" })]);
    expect((await t.fake.all())[0].ip).toBe("10.0.0.1");
  });

  it("writes nothing when nothing changed", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1"), machine("2")]);
    t.fake.api.update.mockClear();
    expect(await t.sync(source, [machine("1"), machine("2")])).toEqual(
      counts({ unchanged: 2, updated: 0 }),
    );
    expect(t.fake.api.update).not.toHaveBeenCalled();
  });

  it("links the one host that has the address and keeps what is the user's", async () => {
    const mine = await t.fake.addByHand({
      name: "My box",
      ip: "10.0.0.1",
      folder: "Mine",
      tags: "keep",
    });
    const source = await t.addSource({ onGone: "delete" });
    expect(await t.sync(source, [machine("1")])).toEqual(
      counts({ linked: 1, created: 0 }),
    );
    // The address follows from now on, the name and folder do not.
    await t.sync(source, [
      machine("1", { name: "x", addresses: ["10.0.0.5"] }),
    ]);
    expect(await t.fake.all()).toEqual([
      expect.objectContaining({
        id: mine.id,
        name: "My box",
        folder: "Mine",
        username: "me",
        tags: "keep,fake,id-1",
        ip: "10.0.0.5",
      }),
    ]);
    // Deleting gone machines never takes a host the user made.
    await t.sync(source, [machine("2")]);
    expect(await t.fake.byName("My box")).toMatchObject({
      tags: "keep,fake,id-1,fake-gone",
    });
  });

  it("does not guess when more hosts share the address", async () => {
    await t.fake.addByHand({ name: "a", ip: "10.0.0.1" });
    await t.fake.addByHand({ name: "b", ip: "10.0.0.1", port: 2222 });
    const source = await t.addSource();
    expect(await t.sync(source, [machine("1")])).toEqual(
      counts({ created: 1, linked: 0 }),
    );
  });

  it("does not bring back a host the user deleted", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1"), machine("2")]);
    await t.fake.api.delete((await t.fake.byName("m-1"))!.id);
    expect(await t.sync(source, [machine("1"), machine("2")])).toEqual(
      counts({ created: 0, unchanged: 1 }),
    );
    expect(await t.fake.all()).toHaveLength(1);
    // A later machine that reuses the id is a new one.
    await t.sync(source, [machine("2")]);
    expect(await t.sync(source, [machine("1"), machine("2")])).toEqual(
      counts({ created: 1 }),
    );
  });

  it("keeps one host for two sources of the same cluster", async () => {
    const one = await t.addSource({ name: "Node 1" });
    const two = await t.addSource({ name: "Node 2" });
    const listing = { machines: [machine("1")], scope: "cluster" };
    await t.sync(one, listing);
    expect(await t.sync(two, listing)).toEqual(counts({ created: 0 }));
    expect(await t.fake.all()).toHaveLength(1);
    expect(await t.store.listLinks([two.id])).toEqual([]);

    // The first node stops working, so the other one looks after it.
    await t.store.update(USER, one.id, { failCount: 1 });
    const moved = { ...listing, machines: [machine("1", { name: "db" })] };
    expect(await t.sync(two, moved)).toEqual(counts({ linked: 1 }));
    expect(await t.fake.all()).toEqual([
      expect.objectContaining({ name: "db", folder: "Node 1" }),
    ]);
    expect(await t.store.listLinks([one.id])).toEqual([]);
    // And the first one does not take it back or add it again.
    await t.store.update(USER, one.id, { failCount: 0 });
    await t.sync(one, moved);
    expect(await t.fake.all()).toHaveLength(1);
  });

  it("treats the same id in another cluster as another machine", async () => {
    const one = await t.addSource({ name: "A" });
    const two = await t.addSource({ name: "B" });
    await t.sync(one, { machines: [machine("1")], scope: "a" });
    await t.sync(two, {
      machines: [machine("1", { addresses: ["10.1.0.1"] })],
      scope: "b",
    });
    expect(await t.fake.all()).toHaveLength(2);
  });

  it("does not add a machine another source already has by address", async () => {
    const one = await t.addSource({ name: "A" });
    const two = await t.addSource({ name: "B", type: "other" });
    await t.sync(one, [machine("1")]);
    await t.sync(two, [machine("x", { addresses: ["10.0.0.1"] })]);
    expect(await t.fake.all()).toHaveLength(1);
    expect(await t.store.listLinks([two.id])).toEqual([]);
  });

  it("takes over hosts an older release imported", async () => {
    const claim = (host: PluginHostRecord): SourceClaim | null => {
      const id = /old-(\w+)/.exec(host.notes ?? "")?.[1];
      return id ? { machineId: id, tags: ["fake", "node-a"] } : null;
    };
    await t.fake.addByHand({
      name: "m-1",
      ip: "10.0.0.7",
      folder: "Lab",
      tags: "fake,node-a,mine,fake-gone",
      notes: "old-1",
    });
    await t.fake.addByHand({
      name: "Renamed by me",
      ip: "db.example.test",
      folder: "Elsewhere",
      tags: "fake",
      notes: "old-2",
    });
    const source = await t.addSource({ folder: "Lab" });
    const moved = (id: string) => machine(id, { tags: ["fake", "node-b"] });
    expect(
      await t.sync(source, [moved("1"), moved("2")], { type: { claim } }),
    ).toEqual(counts({ created: 0, linked: 2 }));
    expect(await t.fake.all()).toEqual([
      expect.objectContaining({
        name: "m-1",
        ip: "10.0.0.1",
        folder: "Lab",
        tags: "fake,mine,node-b",
      }),
      expect.objectContaining({
        name: "Renamed by me",
        ip: "db.example.test",
        folder: "Elsewhere",
        tags: "fake,node-b",
      }),
    ]);
    // Now they are linked, so a rename follows where the name was synced.
    await t.sync(source, [{ ...moved("1"), name: "fresh" }, moved("2")], {
      type: { claim },
    });
    expect((await t.fake.all()).map((host) => host.name)).toEqual([
      "fresh",
      "Renamed by me",
    ]);
  });
});

describe("names a source does not know", () => {
  it("fall back to the id, and never blank a host's name", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1"), machine("2", { name: "" })]);
    expect((await t.fake.all()).map((host) => host.name)).toEqual(["m-1", "2"]);
    await t.sync(source, [machine("1", { name: "" }), machine("2")]);
    expect((await t.fake.all()).map((host) => host.name)).toEqual([
      "m-1",
      "m-2",
    ]);
  });
});

describe("fields edited by hand", () => {
  it("never overwrites a name, address, folder or tag the user changed", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1")]);
    const [host] = await t.fake.all();
    await t.fake.edit(host.id, {
      name: "Mine",
      ip: "vpn.example.test",
      folder: "Private",
      tags: "own,fake",
      port: 2222,
      username: "me",
    });
    await t.sync(source, [
      machine("1", {
        name: "other",
        addresses: ["10.0.0.50"],
        tags: ["fake", "id-1", "extra"],
      }),
    ]);
    expect((await t.fake.all())[0]).toMatchObject({
      name: "Mine",
      ip: "vpn.example.test",
      folder: "Private",
      // id-1 was taken off by hand, extra is new.
      tags: "own,fake,extra",
      port: 2222,
      username: "me",
    });
  });

  it("follows again once the field is put back", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1")]);
    const [host] = await t.fake.all();
    await t.fake.edit(host.id, { name: "Mine" });
    await t.sync(source, [machine("1", { name: "two" })]);
    await t.fake.edit(host.id, { name: "two" });
    await t.sync(source, [machine("1", { name: "two" })]);
    await t.sync(source, [machine("1", { name: "three" })]);
    expect((await t.fake.all())[0].name).toBe("three");
  });

  it("moves only the hosts still where sync put them", async () => {
    const source = await t.addSource({ folder: "One" });
    await t.sync(source, [machine("1"), machine("2")]);
    await t.fake.edit((await t.fake.byName("m-2"))!.id, { folder: "Mine" });
    await t.store.update(USER, source.id, { folder: "Two" });
    await t.sync(source, [machine("1"), machine("2")]);
    expect((await t.fake.all()).map((host) => host.folder)).toEqual([
      "Two",
      "Mine",
    ]);
  });
});

describe("where hosts go", () => {
  it("makes a folder per parent and follows a move", async () => {
    const source = await t.addSource({ placement: "group" });
    const on = (name: string) => [machine("1", { parent: { name } })];
    await t.sync(source, on("pve1"));
    expect((await t.fake.all())[0].folder).toBe("Lab / pve1");
    await t.sync(source, on("pve2"));
    expect((await t.fake.all())[0].folder).toBe("Lab / pve2");
  });

  it("puts hosts under the parent's host, else in the folder", async () => {
    const node = await t.fake.addByHand({ name: "node", ip: "10.0.1.1" });
    const source = await t.addSource({ placement: "parent" });
    await t.sync(source, [
      machine("1", { parent: { name: "a", hostId: node.id } }),
      machine("2", { parent: { name: "b", hostId: null } }),
    ]);
    expect(await t.fake.byName("m-1")).toMatchObject({
      parentHostId: node.id,
      folder: null,
    });
    expect(await t.fake.byName("m-2")).toMatchObject({ folder: "Lab" });
    // The node's host is gone, so the guest goes back to the folder.
    await t.sync(source, [
      machine("1", { parent: { name: "a", hostId: null } }),
      machine("2"),
    ]);
    expect(await t.fake.byName("m-1")).toMatchObject({
      parentHostId: null,
      folder: "Lab",
    });
  });

  it("never puts a host under one that sits below it", async () => {
    const source = await t.addSource({ placement: "parent" });
    await t.sync(source, [machine("1")]);
    const [guest] = await t.fake.all();
    const node = await t.fake.addByHand({ parentHostId: guest.id });
    await t.sync(source, [
      machine("1", { parent: { name: "a", hostId: node.id } }),
    ]);
    expect((await t.fake.all())[0]).toMatchObject({
      parentHostId: null,
      folder: "Lab",
    });
  });

  it("never links the parent's own host as the machine", async () => {
    const node = await t.fake.addByHand({ name: "node", ip: "10.0.0.1" });
    const source = await t.addSource();
    await t.sync(source, [
      machine("1", { parent: { name: "a", hostId: node.id } }),
    ]);
    expect(await t.fake.all()).toHaveLength(2);
  });
});

describe("machines that are gone", () => {
  it("keeps the host by default and notes it", async () => {
    const source = await t.addSource();
    await t.sync(source, [machine("1"), machine("2")]);
    expect(await t.sync(source, [machine("2")])).toEqual(
      counts({ gone: 1, deleted: 0 }),
    );
    expect(await t.fake.byName("m-1")).toMatchObject({ tags: "fake,id-1" });
    const [link] = await t.store.listLinks([source.id]);
    expect(link.goneAt).toBeTruthy();
    // Back again: the same host.
    await t.sync(source, [machine("1"), machine("2")]);
    expect(await t.fake.all()).toHaveLength(2);
    expect((await t.store.listLinks([source.id]))[0].goneAt).toBeNull();
  });

  it("tags it once and takes the tag off when it is back", async () => {
    const source = await t.addSource({ onGone: "tag" });
    await t.sync(source, [machine("1"), machine("2")]);
    await t.sync(source, [machine("2")]);
    const host = (await t.fake.byName("m-1"))!;
    expect(host.tags).toBe("fake,id-1,fake-gone");
    await t.fake.edit(host.id, { tags: "fake,id-1" });
    await t.sync(source, [machine("2")]);
    expect(await t.fake.byName("m-1")).toMatchObject({ tags: "fake,id-1" });
    await t.fake.edit(host.id, { tags: "fake,id-1,fake-gone" });
    await t.sync(source, [machine("1"), machine("2")]);
    expect(await t.fake.byName("m-1")).toMatchObject({ tags: "fake,id-1" });
  });

  it("deletes it only when that was chosen, and adds it again when it returns", async () => {
    const source = await t.addSource({ onGone: "delete" });
    await t.sync(source, [machine("1"), machine("2")]);
    expect(await t.sync(source, [machine("2")])).toEqual(
      counts({ deleted: 1 }),
    );
    expect(await t.fake.all()).toHaveLength(1);
    expect(await t.sync(source, [machine("1"), machine("2")])).toEqual(
      counts({ created: 1 }),
    );
  });

  it("deletes nothing when the list is empty", async () => {
    const source = await t.addSource({ onGone: "delete" });
    await t.sync(source, [machine("1")]);
    expect(await t.sync(source, [])).toEqual(counts({ deleted: 0, gone: 1 }));
    expect(await t.fake.all()).toHaveLength(1);
  });
});

it("keeps the feature's own settings on the host, without rewriting them", async () => {
  const hostSettings = (found: { id: string }) => ({ ref: { id: found.id } });
  const source = await t.addSource();
  await t.sync(source, [machine("1")], { type: { hostSettings } });
  const [host] = await t.fake.all();
  expect(t.fake.settings.get(host.id)).toEqual({ fake: { ref: { id: "1" } } });
  t.fake.api.update.mockClear();
  await t.sync(source, [machine("1")], { type: { hostSettings } });
  expect(t.fake.api.update).not.toHaveBeenCalled();
});

it("goes on with the next machine when one host cannot be written", async () => {
  const source = await t.addSource();
  t.fake.api.create.mockRejectedValueOnce(new Error("locked"));
  expect(await t.sync(source, [machine("1"), machine("2")])).toEqual(
    counts({ created: 1, failed: 1 }),
  );
  expect(t.errors.splice(0)).toHaveLength(1);
});
