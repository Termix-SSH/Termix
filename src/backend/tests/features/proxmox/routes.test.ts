import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUp } from "./support.js";

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  job: { done: vi.fn(), fail: vi.fn() },
}));
vi.mock("../../../jobs/jobs.js", () => ({
  jobs: {
    start: (input: object) => {
      mocks.start(input);
      return mocks.job;
    },
  },
}));

const { registerRoutes } = await import("../../../features/proxmox/routes.js");
const { setRunningConsoleService } =
  await import("../../../features/remote-desktop/console-service.js");

let t: Awaited<ReturnType<typeof setUp>>;
let server: http.Server;
let base: string;

beforeEach(async () => {
  vi.clearAllMocks();
  t = await setUp();
  t.cluster.guests = [
    { vmid: 200, type: "qemu", name: "web", node: "pve1", status: "running" },
    { vmid: 101, type: "lxc", name: "db", node: "pve2", status: "stopped" },
  ];
  const app = express();
  const router = express.Router();
  registerRoutes(router, t.ctx);
  app.use(router);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/guests/${t.node.id}`;
});
afterEach(async () => {
  setRunningConsoleService(null);
  server.close();
  await t.adapter.close();
});

const call = async (method: string, path: string, root = base) => {
  const response = await fetch(root + path, { method });
  return { status: response.status, body: await response.json() };
};

it("lists the guests with the host each one is", async () => {
  const host = await t.fake.addByHand({ name: "My web" });
  t.fake.settings.set(host.id, {
    proxmox: {
      proxmoxConfig: {
        source: {
          source: "proxmox",
          sourceHostId: 999,
          clusterName: "lab",
          node: "pve1",
          vmid: 200,
          type: "qemu",
        },
      },
    },
  });
  expect(await call("GET", "/tree")).toEqual({
    status: 200,
    body: {
      items: [
        {
          vmid: 101,
          type: "lxc",
          name: "db",
          node: "pve2",
          status: "stopped",
          hostId: null,
          hostName: null,
        },
        {
          vmid: 200,
          type: "qemu",
          name: "web",
          node: "pve1",
          status: "running",
          hostId: host.id,
          hostName: "My web",
        },
      ],
      node: "pve1",
    },
  });
});

it("needs connect access to list and edit access to act", async () => {
  t.access.set(t.node.id, "connect");
  expect((await call("GET", "/tree")).status).toBe(200);
  expect((await call("POST", "/200/power/stop")).status).toBe(403);
  expect((await call("POST", "/200/screen")).status).toBe(403);
  t.access.set(t.node.id, "none");
  expect((await call("GET", "/tree")).status).toBe(403);
  expect(t.cluster.power).toEqual([]);
});

it.each(["start", "shutdown", "reboot", "stop"])(
  "sends %s as a job, with the node and type Proxmox gave",
  async (action) => {
    expect((await call("POST", `/101/power/${action}`)).status).toBe(202);
    await vi.waitFor(() => expect(mocks.job.done).toHaveBeenCalled());
    expect(t.cluster.power).toEqual([
      `pvesh create /nodes/pve2/lxc/101/status/${action}`,
    ]);
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({
        title: {
          key: `features.proxmox.job.${action}`,
          params: { name: "db" },
        },
        hostIds: [t.node.id],
      }),
    );
    await vi.waitFor(() =>
      expect(t.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: `proxmox_guest_${action}`,
          success: true,
        }),
      ),
    );
  },
);

it("shows a refused action as a failed job, without the raw text", async () => {
  t.cluster.broken.set("pvesh create", {
    code: 255,
    stderr: "locked (backup)",
  });
  await call("POST", "/200/power/stop");
  await vi.waitFor(() =>
    expect(mocks.job.fail).toHaveBeenCalledWith({
      key: "features.proxmox.job.failed",
    }),
  );
  expect(t.record).toHaveBeenCalledWith(
    expect.objectContaining({ success: false }),
  );
});

it("is done once the guest list shows the new state", async () => {
  t.cluster.listLag = 2;
  const guest = t.cluster.guests.find((entry) => entry.vmid === 200)!;
  guest.status = "running";
  await call("POST", "/200/power/shutdown");
  await vi.waitFor(() => expect(t.cluster.power).toHaveLength(1));
  expect(mocks.job.done).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(mocks.job.done).toHaveBeenCalled(), 8000);
  expect(guest.status).toBe("stopped");
}, 10_000);

it("refuses a guest or action it does not know", async () => {
  for (const [path, status] of [
    ["/200/power/destroy", 400],
    ["/abc/power/stop", 400],
    ["/1;reboot/power/stop", 400],
    ["/999/power/stop", 404],
    ["/abc/screen", 400],
  ] as const)
    expect((await call("POST", encodeURI(path))).status, path).toBe(status);
  expect(t.cluster.power).toEqual([]);
});

it("refuses a host id that is not one", async () => {
  expect((await call("GET", "/tree", base.replace(/\d+$/, "abc"))).status).toBe(
    400,
  );
});

it("says what is wrong as a text key only", async () => {
  t.state.offline = true;
  const { status, body } = await call("GET", "/tree");
  expect(status).toBe(502);
  expect(body).toEqual({
    error: "Proxmox did not answer",
    key: "features.proxmox.errors.connect",
  });
});

it("gives a token for a VM's screen", async () => {
  setRunningConsoleService({ openStream: async () => ({ token: "tok" }) });
  expect(await call("POST", "/200/screen")).toEqual({
    status: 200,
    body: { token: "tok" },
  });
});
