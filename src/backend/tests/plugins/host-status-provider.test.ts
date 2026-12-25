import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hostStatus,
  hostStatusPort,
  provideHostStatus,
  type HostStatusProvider,
} from "../../plugins/host-status-provider.js";

const rows = vi.hoisted(() => new Map<number, object>());
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => ({
    listStatusTargets: async ({ hostIds }: { hostIds: number[] }) =>
      hostIds.flatMap((id) => rows.get(id) ?? []),
  }),
}));

function fakeProvider(label: string): HostStatusProvider & {
  ports: string[];
} {
  const ports: string[] = [];
  return {
    ports,
    start: vi.fn(),
    stop: vi.fn(),
    get: (hostId) => ({ status: "online", lastChecked: `${label}:${hostId}` }),
    statusesFor: async () => new Map(),
    refresh: vi.fn(async () => {}),
    check: async (hostId) => ({
      status: "offline",
      lastChecked: `${label}:${hostId}`,
    }),
    reportLogin: vi.fn(),
    registerPort: (type) => {
      ports.push(`+${type}`);
      return () => ports.push(`-${type}`);
    },
    getIntervalSeconds: async () => 45,
    setIntervalSeconds: vi.fn(async () => {}),
  };
}

beforeEach(() => {
  hostStatus.stop();
});

describe("host status provider", () => {
  it("answers unknown when nothing provides status", async () => {
    expect(hostStatus.get(1)).toBeNull();
    expect((await hostStatus.statusesFor("u", null)).size).toBe(0);
    expect(await hostStatus.check(1)).toBeNull();
    expect(await hostStatus.getIntervalSeconds()).toBe(30);
  });

  it("refuses a second provider", () => {
    const remove = provideHostStatus("one", fakeProvider("one"));
    expect(() => provideHostStatus("two", fakeProvider("two"))).toThrow(
      /already provided by plugin "one"/,
    );
    remove();
  });

  it("starts and stops a provider that comes and goes", () => {
    hostStatus.start();
    const provider = fakeProvider("one");
    const remove = provideHostStatus("one", provider);
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(hostStatus.get(1)?.lastChecked).toBe("one:1");

    remove();
    expect(provider.stop).toHaveBeenCalledTimes(1);
    expect(hostStatus.get(1)).toBeNull();
  });

  it("keeps registered ports for a provider that comes later", () => {
    const drop = hostStatus.registerPort("rdp", () => 3389);
    const provider = fakeProvider("one");
    const remove = provideHostStatus("one", provider);
    expect(provider.ports).toEqual(["+rdp"]);

    drop();
    expect(provider.ports).toEqual(["+rdp", "-rdp"]);
    remove();
  });

  it("says which port tells that a host is up", async () => {
    const drops = [
      hostStatus.registerPort("vnc", () => null as never),
      hostStatus.registerPort("rdp", (hostId) => {
        if (hostId === 2) throw new Error("no settings");
        return 3390;
      }),
    ];
    rows.set(1, { port: 22, connectionType: "rdp" });
    rows.set(2, { port: 22, connectionType: "rdp" });
    rows.set(3, { port: 2222, connectionType: null });
    rows.set(4, { port: 22, connectionType: "vnc" });
    expect(await hostStatusPort(1)).toBe(3390);
    expect(await hostStatusPort(2)).toBe(22);
    expect(await hostStatusPort(3)).toBe(2222);
    expect(await hostStatusPort(4)).toBe(22);
    expect(await hostStatusPort(5)).toBeUndefined();
    for (const drop of drops) drop();
  });
});
