import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  links: (async () => []) as () => Promise<unknown[]>,
  mismatches: [] as Array<Record<string, unknown>>,
  updates: [] as unknown[],
  failAt: 0,
  warn: vi.fn(),
}));

vi.mock("../../sync/client/link-store.js", () => ({
  listLinks: () => state.links(),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostDefaultsRepository: () => ({
    listSshPortMismatches: async () => state.mismatches,
    updateSshPortRow: async (row: unknown, values: unknown) => {
      if (state.updates.length + 1 === state.failAt) {
        throw new Error("connection lost");
      }
      state.updates.push({ row, values });
      return true;
    },
  }),
}));
vi.mock("../../logging/logger.js", () => ({
  databaseLogger: { info: vi.fn(), warn: state.warn },
}));

const { runSshPortRepairMigration } =
  await import("../../upgrade/ssh-port-repair-migration.js");

const legacy = {
  id: 1,
  port: 2222,
  sshPort: 22,
  defaultOverrides: '{"core":[]}',
  connectionType: "ssh",
  enableSsh: true,
  sharedSource: null,
};

beforeEach(() => {
  state.links = async () => [];
  state.mismatches = [{ ...legacy }];
  state.updates = [];
  state.failAt = 0;
  state.warn.mockClear();
});

describe("runSshPortRepairMigration", () => {
  it("repairs a port that differs", async () => {
    await runSshPortRepairMigration();
    expect(state.updates).toEqual([
      {
        row: legacy,
        values: { sshPort: 2222, defaultOverrides: '{"core":["sshPort"]}' },
      },
    ]);
  });

  it("stops at a failure and says so", async () => {
    state.mismatches = [1, 2, 3].map((id) => ({ ...legacy, id }));
    state.failAt = 2;
    await runSshPortRepairMigration();
    expect(state.updates).toHaveLength(1);
    expect(state.warn).toHaveBeenCalledOnce();
  });

  it("skips a linked desktop, whose sync would push every repair", async () => {
    state.links = async () => [{ id: "link" }];
    await runSshPortRepairMigration();
    expect(state.updates).toEqual([]);
  });

  it("skips when it cannot tell whether a link exists", async () => {
    state.links = async () => {
      throw new Error("locked");
    };
    await runSshPortRepairMigration();
    expect(state.updates).toEqual([]);
    expect(state.warn).toHaveBeenCalledOnce();
  });

  it("never fails the boot", async () => {
    state.mismatches = null as never;
    await expect(runSshPortRepairMigration()).resolves.toBeUndefined();
    expect(state.warn).toHaveBeenCalledOnce();
  });
});
