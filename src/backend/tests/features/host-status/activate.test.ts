import { afterEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({
  targets: [] as Array<Record<string, unknown>>,
  reachable: true,
  allowed: null as Set<number> | null,
}));

vi.mock("../../../plugins/ctx-probe.js", () => ({
  loadProbeTargets: async (_user: string, hostIds?: number[]) =>
    probe.targets.filter(
      (target) => !hostIds || hostIds.includes(Number(target.id)),
    ),
  probeHost: async () => probe.reachable,
}));
vi.mock("../../../plugins/probe/tcp-ping.js", () => ({
  tcpPing: async () => probe.reachable,
}));
vi.mock("../../../hosts/connect-policy.js", () => ({
  probeAllowedHostIds: async (_user: string, ids: number[]) =>
    probe.allowed ?? new Set(ids),
}));
vi.mock("../../../hosts/host-session-status.js", () => ({
  hostSessionStatus: { hasActiveSession: () => false },
}));
vi.mock("../../../database/repositories/factory.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockRepositoryFactory,
  ),
);
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import {
  featureCoreMocks,
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import {
  hostStatus,
  hostStatusProviderId,
} from "../../../plugins/host-status-provider.js";
import { getAction } from "../../../operations/registry.js";
import { manifest } from "../../../features/host-status/manifest.js";
import { migrations as hostStatusMigrations } from "../../../features/host-status/migrations.js";
import { CHECK_ACTION } from "../../../features/host-status/operations.js";
import { createStatusDeps } from "../../../features/host-status/deps.js";
import { parseHostIds } from "../../../features/host-status/routes.js";

function probeTarget(id: number) {
  return {
    id,
    ownerUserId: "user-1",
    ip: `10.0.0.${id}`,
    port: 22,
    connectionType: "ssh",
    jumpHosts: [],
    statusCheckEnabled: true,
    statusCheckInterval: null,
  };
}

let server: FeatureServer | null = null;

async function boot(
  options: {
    permissions?: string[];
    targets?: ReturnType<typeof probeTarget>[];
    reachable?: boolean;
  } = {},
) {
  probe.targets = options.targets ?? [];
  probe.reachable = options.reachable ?? true;
  probe.allowed = null;
  server = await startFeature({
    manifest,
    migrations: hostStatusMigrations,
    load: () => import("../../../features/host-status/index.js"),
    permissions: options.permissions,
  });
  return server;
}

afterEach(async () => {
  hostStatus.stop();
  await server?.close();
  server = null;
});

describe("start", () => {
  it("becomes the host status provider and gives it back on stop", async () => {
    await boot();
    expect(hostStatusProviderId()).toBe("host-status");
    expect(getAction(CHECK_ACTION)?.pluginId).toBe("host-status");
    await server!.close();
    server = null;
    expect(hostStatusProviderId()).toBeNull();
    expect(getAction(CHECK_ACTION)).toBeUndefined();
  });

  it("refuses to start without its action in the manifest", async () => {
    await expect(
      startFeature({
        manifest: { ...manifest, contributes: {} },
        migrations: hostStatusMigrations,
        load: () => import("../../../features/host-status/index.js"),
      }),
    ).rejects.toThrow(/host-status\.check/);
    hostStatus.stop();
  });
});

describe("routes", () => {
  it("returns statuses for the hosts the user can reach", async () => {
    await boot({ targets: [probeTarget(1), probeTarget(2)] });
    const res = await server!.request("GET", "/");
    expect(res.status).toBe(200);
    expect(res.body[1].status).toBe("online");
    expect(res.body[2].status).toBe("online");
  });

  it("leaves out hosts the connect policy does not allow probing", async () => {
    await boot({ targets: [probeTarget(1), probeTarget(2)] });
    probe.allowed = new Set([2]);
    const res = await server!.request("GET", "/");
    expect(Object.keys(res.body)).toEqual(["2"]);
  });

  it("reports offline for an unreachable host", async () => {
    await boot({ targets: [probeTarget(1)], reachable: false });
    const res = await server!.request("GET", "/");
    expect(res.body[1].status).toBe("offline");
  });

  it("limits the answer to the requested ids", async () => {
    await boot({ targets: [probeTarget(1), probeTarget(2)] });
    const res = await server!.request("GET", "/?hostIds=2");
    expect(Object.keys(res.body)).toEqual(["2"]);
  });

  it("checks nothing for an account that is off", async () => {
    await boot({ targets: [probeTarget(1)] });
    featureCoreMocks.disabledUsers.add("user-1");
    const { deps } = createStatusDeps(server!.ctx, () => {
      throw new Error("no alerts here");
    });
    await expect(deps.loadTargets({ forUser: "user-1" })).rejects.toThrow(
      /account is off/,
    );
    expect(await deps.loadTargets({})).toEqual([]);
  });

  it("restarts checks on refresh", async () => {
    await boot({ targets: [probeTarget(1)] });
    const res = await server!.request("POST", "/refresh", { body: {} });
    expect(res.status).toBe(200);
  });

  it("keeps the interval settings to admins", async () => {
    await boot();
    expect((await server!.request("GET", "/settings")).status).toBe(403);
    expect(
      (
        await server!.request("PUT", "/settings", {
          body: { statusCheckInterval: 60 },
        })
      ).status,
    ).toBe(403);
  });

  it("reads and saves the interval for an admin", async () => {
    await boot({ permissions: ["admin.plugins.manage"] });
    expect((await server!.request("GET", "/settings")).body).toEqual({
      statusCheckInterval: 30,
    });
    const saved = await server!.request("PUT", "/settings", {
      body: { statusCheckInterval: 90 },
    });
    expect(saved.status).toBe(200);
    expect(await server!.ctx.settings.get("intervalSeconds")).toBe(90);
    expect((await server!.request("GET", "/settings")).body).toEqual({
      statusCheckInterval: 90,
    });
  });

  it.each([4, 3601, 1.5, "abc"])(
    "refuses the interval %s",
    async (statusCheckInterval) => {
      await boot({ permissions: ["admin.plugins.manage"] });
      const res = await server!.request("PUT", "/settings", {
        body: { statusCheckInterval },
      });
      expect(res.status).toBe(400);
    },
  );
});

describe("parseHostIds", () => {
  it("treats a missing value as all hosts", () => {
    expect(parseHostIds(undefined)).toBeNull();
  });

  it("keeps only positive integers", () => {
    expect(parseHostIds("1,2,x,-3,0,4")).toEqual([1, 2, 4]);
    expect(parseHostIds(["1"])).toEqual([]);
  });
});
