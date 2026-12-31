import { afterEach, expect, it, vi } from "vitest";
import { loadedPlugins } from "../../plugins/loaded.js";
import {
  getPluginRuntime,
  resetPluginRuntime,
  setFeatureStarter,
} from "../../plugins/runtime.js";

afterEach(() => resetPluginRuntime());

it("is empty until the runtime has a loader, then reads that loader", async () => {
  expect(loadedPlugins().list()).toEqual([]);
  expect(loadedPlugins().get("notes")).toBeUndefined();
  await expect(
    loadedPlugins().reportError("notes", new Error("boom")),
  ).resolves.toBeUndefined();

  const { loader } = getPluginRuntime();
  expect(loadedPlugins()).toBe(loader);

  resetPluginRuntime();
  expect(loadedPlugins().list()).toEqual([]);
});

it("starts a built-in feature with the starter the boot hands in", async () => {
  const { loader } = getPluginRuntime();
  await loader.loadAll();
  await expect(loader.activate("totp")).rejects.toThrow(
    "Nothing starts built-in features",
  );

  const start = vi.fn(async () => {
    const { createPluginHandle } = await import("../../plugins/ctx.js");
    return createPluginHandle("totp", { activate: () => undefined });
  });
  setFeatureStarter(start);
  await loader.activate("totp");
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ id: "totp" }));
  expect(loadedPlugins().get("totp")?.state).toBe("active");
});
