/**
 * Starting a built-in feature: migrations first, then start; a feature that
 * throws leaves nothing registered behind and its error reaches the loader.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  migrate: vi.fn(async (): Promise<string[]> => []),
  dataMoves: vi.fn(async () => undefined),
  start: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("../../database/db/index.js", () => ({ getDb: vi.fn() }));
vi.mock("../../database/db/dialect.js", async (importActual) => ({
  ...(await importActual<typeof import("../../database/db/dialect.js")>()),
  resolveDatabaseDialect: () => "sqlite",
}));
vi.mock("../../plugins/data.js", () => ({
  migrateFromSource: state.migrate,
  registerTable: () => ({}),
}));
vi.mock("../../upgrade/plugin-data-moves.js", () => ({
  runPluginDataMoves: state.dataMoves,
}));
vi.mock("../../features/list.js", () => ({
  getBuiltInFeature: (id: string) =>
    id === "sample"
      ? {
          manifest: { id },
          migrations: {
            sqlite: [
              { id: "0001_init", sql: 'CREATE TABLE "p_sample_x" (id text);' },
            ],
            postgres: [],
            mysql: [],
          },
          load: async () => ({ start: state.start, stop: state.stop }),
        }
      : undefined,
}));

import { startBuiltInFeature } from "../../features/runtime.js";
import type { PluginManifest } from "../../plugins/manifest.js";

const manifest = { id: "sample", name: "Sample" } as PluginManifest;

beforeEach(() => {
  state.migrate.mockReset().mockResolvedValue([]);
  state.dataMoves.mockReset();
  state.start.mockReset();
  state.stop.mockReset();
});

describe("startBuiltInFeature", () => {
  it("runs the feature's migrations for the dialect, then starts it", async () => {
    const order: string[] = [];
    state.migrate.mockImplementation(async () => {
      order.push("migrate");
      return ["0001_init"];
    });
    state.dataMoves.mockImplementation(async () => void order.push("moves"));
    state.start.mockImplementation(() => void order.push("start"));

    const handle = await startBuiltInFeature(manifest);

    expect(order).toEqual(["migrate", "moves", "start"]);
    expect(state.migrate).toHaveBeenCalledWith(
      "sample",
      [expect.objectContaining({ id: "0001_init" })],
      { dialect: "sqlite" },
    );
    await handle.module.deactivate?.();
    expect(state.stop).toHaveBeenCalledTimes(1);
  });

  it("skips data moves when nothing was applied", async () => {
    await startBuiltInFeature(manifest);
    expect(state.dataMoves).not.toHaveBeenCalled();
  });

  it("disposes what start registered when start throws", async () => {
    const disposed = vi.fn();
    state.start.mockImplementation(
      (ctx: { disposables: { add: (fn: () => void) => void } }) => {
        ctx.disposables.add(disposed);
        throw new Error("broken");
      },
    );

    await expect(startBuiltInFeature(manifest)).rejects.toThrow("broken");
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(state.stop).not.toHaveBeenCalled();
  });

  it("never starts a feature whose migrations fail", async () => {
    state.migrate.mockRejectedValue(new Error("checksum"));
    await expect(startBuiltInFeature(manifest)).rejects.toThrow("checksum");
    expect(state.start).not.toHaveBeenCalled();
  });

  it("refuses an id that is not built in", async () => {
    await expect(
      startBuiltInFeature({ id: "other" } as PluginManifest),
    ).rejects.toThrow(/No built-in feature/);
  });
});
