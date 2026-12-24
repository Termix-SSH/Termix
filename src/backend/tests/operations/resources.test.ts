import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  accessCalls: 0,
  settingsCalls: 0,
  targetCalls: 0,
  targets: [1, 2, 3],
  runs: [] as number[],
  hold: null as Promise<void> | null,
  denied: new Set<number>(),
}));

vi.mock("../../operations/registry.js", () => ({
  getAction: (id: string) => ({
    pluginId: "demo",
    action: { id, hostAccess: "view", when: { settings: { on: true } } },
  }),
}));
vi.mock("../../plugins/index.js", () => ({
  getPluginRuntime: () => ({
    loader: { get: () => ({ manifest: { id: "demo" } }) },
  }),
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      hostAccessChecker: async () => {
        state.accessCalls++;
        return (hostId: number) => ({ hasAccess: !state.denied.has(hostId) });
      },
    }),
  },
}));
vi.mock("../../plugins/ctx-probe.js", () => ({
  loadProbeTargets: async () => {
    state.targetCalls++;
    return state.targets.map((id) => ({ id }));
  },
}));
vi.mock("../../operations/hosts.js", () => ({
  whenSettings: async (_manifest: unknown, ids: number[]) => {
    state.settingsCalls++;
    return new Map(ids.map((id) => [id, { on: id !== 3 }]));
  },
}));
vi.mock("../../plugins/sdk/operations.js", () => ({
  matchesWhen: (_when: unknown, host: { settings: { on: boolean } }) =>
    host.settings.on,
}));
vi.mock("../../plugins/host-status-provider.js", () => ({
  hostStatus: { get: () => null },
}));
vi.mock("../../operations/gate.js", () => ({
  runOperation: async ({ hostId }: { hostId: number }) => {
    state.runs.push(hostId);
    await state.hold;
    return { status: "success", data: { status: "ok" } };
  },
  OperationError: class extends Error {},
}));

import { MAX_RUNNING } from "../../operations/limits.js";
import {
  clearResourceCache,
  createReadScope,
  readAcrossHosts,
} from "../../operations/resources.js";

const origin = { kind: "ui" } as never;

beforeEach(() => {
  clearResourceCache();
  state.accessCalls = 0;
  state.settingsCalls = 0;
  state.targetCalls = 0;
  state.targets = [1, 2, 3];
  state.runs = [];
  state.hold = null;
  state.denied.clear();
});

describe("readAcrossHosts", () => {
  it("keeps host order and skips hosts the action does not apply to", async () => {
    state.denied.add(2);
    const reads = await readAcrossHosts({
      userId: "u",
      actionId: "demo.a",
      origin,
    });
    expect(reads).toEqual([
      { hostId: 1, state: "loading" },
      { hostId: 2, state: "no-access" },
    ]);
  });

  it("looks access and settings up once for reads sharing a scope", async () => {
    const scope = createReadScope();
    for (const actionId of ["demo.a", "demo.b", "demo.c"]) {
      await readAcrossHosts({ userId: "u", actionId, origin, scope });
    }
    expect(state.targetCalls).toBe(1);
    expect(state.accessCalls).toBe(1);
    expect(state.settingsCalls).toBe(1);
  });

  it("reads a big fleet a part at a time, leaves room for people and starts with hosts never read", async () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    state.targets = [1];
    await readAcrossHosts({ userId: "u", actionId: "demo.a", origin });
    await settle();

    let release = () => {};
    state.hold = new Promise((resolve) => (release = resolve));
    state.runs = [];
    state.targets = Array.from({ length: 1000 }, (_, i) => i + 1);
    const read = () =>
      readAcrossHosts({
        userId: "u",
        actionId: "demo.a",
        origin,
        refresh: true,
      });
    expect(await read()).toHaveLength(999);
    await settle();
    expect(state.runs).toHaveLength(MAX_RUNNING / 2);
    expect(state.runs).not.toContain(1);

    release();
    await settle();
    expect(state.runs).toHaveLength(MAX_RUNNING / 2 + 256);
    await read();
    await settle();
    expect(new Set(state.runs).size).toBeGreaterThan(MAX_RUNNING / 2 + 256);
  });
});
