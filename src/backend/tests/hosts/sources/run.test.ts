import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { machine, setUp, USER } from "./support.js";
import type { SourceMachines } from "../../../hosts/sources/types.js";

const mocks = vi.hoisted(() => ({
  store: null as unknown,
  denied: new Set<string>(),
  alert: vi.fn(async (_notification: object) => {}),
  linked: false,
  job: {
    update: vi.fn(),
    done: vi.fn(),
    fail: vi.fn(),
    stopped: vi.fn(),
  },
  start: vi.fn(),
  publish: vi.fn(),
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostSourceRepository: () => mocks.store,
}));
vi.mock("../../../utils/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hasPermission: async (_user: string, permission: string) =>
        !mocks.denied.has(permission),
    }),
  },
}));
vi.mock("../../../notify/core-notify.js", () => ({
  sendCoreAlert: mocks.alert,
}));
vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async (id: number, user: string) =>
    id === 7 && user === "user-1" ? { id, username: "ops" } : null,
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));
vi.mock("../../../http/user-events.js", () => ({
  userEvents: { publish: mocks.publish },
}));
vi.mock("../../../jobs/jobs.js", () => ({
  JOBS_TOPIC: "jobs",
  jobs: {
    start: (input: object) => {
      mocks.start(input);
      return mocks.job;
    },
  },
}));

const { registerSourceType, sourceType, listSourceTypes } =
  await import("../../../hosts/sources/registry.js");
const { syncSource, startSourceJob, isSourceRunning } =
  await import("../../../hosts/sources/run.js");
const { isDue, runDueSources } =
  await import("../../../hosts/sources/schedule.js");
const { SourceError } = await import("../../../hosts/sources/types.js");
const { getActor } = await import("../../../plugins/actor.js");

let t: Awaited<ReturnType<typeof setUp>>;
let unregister: () => void;
let list = vi.fn<() => Promise<SourceMachines>>();

beforeEach(async () => {
  t = await setUp();
  mocks.store = t.store;
  mocks.denied.clear();
  mocks.linked = false;
  vi.clearAllMocks();
  list = vi.fn(async () => ({ machines: [machine("1")] }));
  unregister = registerSourceType({
    ...t.type,
    permission: "fake.view",
    list,
  });
});
afterEach(async () => {
  unregister();
  await t.adapter.close();
});

const reload = async (id: number) => (await t.store.findForUser(USER, id))!;

describe("a sync", () => {
  it("runs as the owner and saves how it went", async () => {
    let actor: string | undefined;
    list.mockImplementation(async () => {
      actor = getActor();
      return { machines: [machine("1")], scope: "lab" };
    });
    const source = await t.addSource();
    expect(await syncSource(source)).toMatchObject({ created: 1 });
    expect(actor).toBe(USER);
    expect(await reload(source.id)).toMatchObject({
      lastStatus: "ok",
      failCount: 0,
      scope: "lab",
    });
    expect(isSourceRunning(source.id)).toBe(false);
    // Open windows hear about the new hosts.
    expect(mocks.publish).toHaveBeenCalledWith(
      USER,
      "jobs",
      "hosts-changed",
      {},
    );
  });

  it("takes the login name from the credential for a machine with its own login", async () => {
    await t.adapter.exec(`
      INSERT INTO ssh_credentials (id, user_id, name, auth_type)
      VALUES (7, 'user-1', 'Key', 'key');
    `);
    list.mockResolvedValue({
      machines: [machine("1", { login: "tailscale" }), machine("2")],
    });
    await syncSource(
      await t.addSource({ authType: "credential", credentialId: 7 }),
    );
    expect(await t.fake.all()).toMatchObject([
      { authType: "tailscale", username: "ops", credentialId: null },
      { authType: "credential", credentialId: 7 },
    ]);
  });

  it("does not run twice at once", async () => {
    const source = await t.addSource();
    const first = syncSource(source);
    expect(isSourceRunning(source.id)).toBe(true);
    expect(await syncSource(source)).toBeNull();
    await first;
  });

  it("adds a machine once when two nodes of a cluster sync together", async () => {
    list.mockImplementation(async () => ({
      machines: [machine("1")],
      scope: "cluster",
    }));
    const one = await t.addSource({ name: "Node 1" });
    const two = await t.addSource({ name: "Node 2" });
    await Promise.all([syncSource(one), syncSource(two)]);
    expect(await t.fake.all()).toHaveLength(1);
  });

  it("alerts once when a source keeps failing", async () => {
    list.mockRejectedValue(new SourceError("fake.error.login", { name: "x" }));
    const source = await t.addSource();
    for (let i = 0; i < 5; i++) {
      await expect(syncSource(await reload(source.id))).rejects.toThrow();
    }
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    expect(mocks.alert.mock.calls[0][0]).toMatchObject({
      audience: { userId: USER },
    });
    expect(await reload(source.id)).toMatchObject({
      lastStatus: "error",
      failCount: 5,
      lastError: JSON.stringify({
        key: "fake.error.login",
        params: { name: "x" },
      }),
    });
    // It works again, so the next streak alerts again.
    list.mockResolvedValue({ machines: [] });
    await syncSource(await reload(source.id));
    expect((await reload(source.id)).failCount).toBe(0);
  });

  it("does not save or show raw error text", async () => {
    list.mockRejectedValue(new Error("token abc rejected"));
    const source = await t.addSource();
    await expect(syncSource(source)).rejects.toThrow();
    expect((await reload(source.id)).lastError).toBe(
      JSON.stringify({ key: "hostSources.error.failed" }),
    );
  });

  it.each(["hosts.create", "hosts.edit", "fake.view"])(
    "stops when the owner lost %s",
    async (permission) => {
      mocks.denied.add(permission);
      const source = await t.addSource();
      await expect(syncSource(source)).rejects.toMatchObject({
        key: "hostSources.error.notAllowed",
      });
      expect(list).not.toHaveBeenCalled();
    },
  );

  it("says so when the feature is off", async () => {
    const source = await t.addSource({ type: "none" });
    await expect(syncSource(source)).rejects.toMatchObject({
      key: "hostSources.error.typeOff",
    });
  });
});

describe("a sync someone started", () => {
  const settled = (what: "done" | "fail" | "stopped") =>
    vi.waitFor(() => expect(mocks.job[what]).toHaveBeenCalled());

  it("is a job with a summary", async () => {
    const source = await t.addSource();
    expect(startSourceJob(source, new Set(["1"]))).toBe(true);
    expect(startSourceJob(source)).toBe(false);
    await settled("done");
    expect(mocks.start.mock.calls[0][0]).toMatchObject({
      ownerId: USER,
      title: { key: "hostSources.job.importing", params: { name: "Lab" } },
    });
    expect(mocks.job.done).toHaveBeenCalledWith({
      key: "hostSources.job.done",
      params: { added: 1, updated: 0, gone: 0 },
    });
  });

  it("tells what is waiting, what was not added and what failed", async () => {
    const waiting = await t.addSource();
    list.mockResolvedValue({ machines: [machine("1", { addresses: [] })] });
    startSourceJob(waiting);
    await settled("done");
    expect(mocks.job.done.mock.calls[0][0].key).toBe(
      "hostSources.job.doneWaiting",
    );

    mocks.job.done.mockClear();
    list.mockResolvedValue({ machines: [machine("2")] });
    startSourceJob(await t.addSource({ keepInSync: false }));
    await settled("done");
    expect(mocks.job.done.mock.calls[0][0]).toEqual({
      key: "hostSources.job.doneNotAdded",
      params: { updated: 0, count: 1 },
    });

    t.fake.api.create.mockRejectedValueOnce(new Error("locked"));
    startSourceJob(await t.addSource({ name: "Third" }));
    await settled("fail");
    expect(mocks.job.fail.mock.calls[0][0]).toEqual({
      key: "hostSources.job.partial",
      params: { count: 1 },
    });
  });

  it("shows why it failed", async () => {
    list.mockRejectedValue(new SourceError("fake.error.login"));
    startSourceJob(await t.addSource());
    await settled("fail");
    expect(mocks.job.fail).toHaveBeenCalledWith({ key: "fake.error.login" });
  });

  it("can be stopped, which is not a failure", async () => {
    let go!: () => void;
    list.mockImplementation(
      () =>
        new Promise((resolve) => {
          go = () => resolve({ machines: [machine("1")] });
        }),
    );
    const source = await t.addSource();
    startSourceJob(source);
    await vi.waitFor(() => expect(list).toHaveBeenCalled());
    mocks.start.mock.calls[0][0].stop();
    go();
    await settled("stopped");
    expect(await t.fake.all()).toEqual([]);
    expect((await reload(source.id)).failCount).toBe(0);
  });
});

describe("the schedule", () => {
  it("knows when a source is due", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const at = (lastSyncAt: string | null, intervalMinutes = 60) =>
      isDue({ lastSyncAt, intervalMinutes }, now);
    expect(at(null)).toBe(true);
    expect(at("2026-12-22T11:30:00Z")).toBe(false);
    expect(at("2026-12-22T11:00:00Z")).toBe(true);
    // Never more often than the shortest interval.
    expect(at("2026-12-22T11:58:00Z", 1)).toBe(false);
  });

  it("syncs what is due, and nothing on a linked desktop", async () => {
    const source = await t.addSource();
    await t.addSource({ keepInSync: false });
    await t.addSource({ type: "none" });
    mocks.linked = true;
    await runDueSources();
    expect(list).not.toHaveBeenCalled();
    mocks.linked = false;
    await runDueSources();
    await runDueSources();
    expect(list).toHaveBeenCalledTimes(1);
    expect((await reload(source.id)).lastStatus).toBe("ok");
    expect(mocks.start).not.toHaveBeenCalled();
  });
});

it("forgets a type when its feature stops", () => {
  expect(listSourceTypes().map((type) => type.id)).toEqual(["fake"]);
  unregister();
  expect(sourceType("fake")).toBeNull();
});
