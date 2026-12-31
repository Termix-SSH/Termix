import { describe, expect, it } from "vitest";
import {
  connectError,
  createPveshRunner,
  guestPath,
  parseCluster,
  parseGuests,
  powerCommand,
  type Guest,
} from "../../../features/proxmox/pvesh.js";
import { FakeClient } from "../docker/fake-ssh.js";

const guest: Guest = {
  vmid: 100,
  type: "qemu",
  name: "web",
  node: "pve1",
  status: "running",
};

const runner = (client: FakeClient, password?: string) =>
  createPveshRunner(client as never, password);

describe("running pvesh", () => {
  it("runs it as it is for root, asking once who it is", async () => {
    const client = new FakeClient([
      [/^id -u$/, { stdout: "0\n" }],
      [/^pvesh/, { stdout: "[]" }],
    ]);
    const run = runner(client);
    expect((await run("pvesh get /nodes")).stdout).toBe("[]");
    await run("pvesh get /nodes");
    expect(client.commands).toEqual([
      "id -u",
      "pvesh get /nodes",
      "pvesh get /nodes",
    ]);
  });

  it("uses sudo without a password for another user", async () => {
    const client = new FakeClient([
      [/^id -u$/, { stdout: "1000" }],
      [/^sudo -n pvesh/, { stdout: "[]" }],
    ]);
    expect((await runner(client)("pvesh get /nodes")).stdout).toBe("[]");
  });

  it("sends the sudo password on stdin, never in the command", async () => {
    const client = new FakeClient([
      [/^id -u$/, { stdout: "1000" }],
      [/sudo/, { code: 1, stderr: "nope" }],
      [/^pvesh/, { stdout: "plain" }],
    ]);
    // With sudo refused it still tries as the user itself.
    expect((await runner(client, "hunter2")("pvesh get /nodes")).stdout).toBe(
      "plain",
    );
    expect(client.commands.join()).not.toContain("hunter2");
  });
});

describe("what gets into a command", () => {
  it("builds the path of a guest", () => {
    expect(guestPath(guest)).toBe("/nodes/pve1/qemu/100");
    expect(powerCommand(guest, "stop")).toBe(
      "pvesh create /nodes/pve1/qemu/100/status/stop",
    );
  });

  it.each([
    { node: "pve1; rm -rf /" },
    { node: "" },
    { node: "$(id)" },
    { vmid: 0 },
    { vmid: Number.NaN },
    { type: "node" as never },
  ])("refuses %o", (bad) => {
    expect(() => powerCommand({ ...guest, ...bad }, "start")).toThrow();
  });

  it("refuses an action that is not one", () => {
    expect(() => powerCommand(guest, "destroy" as never)).toThrow();
  });
});

describe("reading the cluster", () => {
  it("skips templates, other rows and names it could not use", () => {
    expect(
      parseGuests([
        {
          type: "qemu",
          vmid: 100,
          name: "web",
          node: "pve1",
          status: "running",
        },
        { type: "lxc", vmid: "101", node: "pve1" },
        { type: "qemu", vmid: 9000, node: "pve1", template: 1 },
        { type: "storage", node: "pve1" },
        { type: "qemu", vmid: 102, node: "a b" },
        { type: "qemu", vmid: "x", node: "pve1" },
      ]),
    ).toEqual([
      guest,
      { vmid: 101, type: "lxc", name: "", node: "pve1", status: "unknown" },
    ]);
    expect(() => parseGuests({})).toThrow();
  });

  it("reads the cluster's name and nodes", () => {
    expect(
      parseCluster([
        { type: "cluster", name: "lab" },
        { type: "node", name: "pve1", ip: "10.1.0.1", local: 1 },
        { type: "node", name: "pve2", local: 0 },
        { type: "node", name: "b;d" },
      ]),
    ).toEqual({
      name: "lab",
      nodes: [
        { name: "pve1", ip: "10.1.0.1", local: true },
        { name: "pve2", ip: null, local: false },
      ],
    });
    expect(parseCluster(null)).toEqual({ name: null, nodes: [] });
  });
});

it("tells a host key that is not trusted from a host that is not there", () => {
  expect(connectError(new Error("connect ECONNREFUSED")).key).toBe(
    "features.proxmox.errors.connect",
  );
  expect(connectError("The host's key has changed").key).toBe(
    "features.proxmox.errors.hostKey",
  );
});
