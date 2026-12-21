import { beforeEach, expect, it, vi } from "vitest";

const rbacApi = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/main-axios", () => ({ rbacApi }));

import {
  forgetPluginUserSettings,
  getPluginUserSettings,
  updatePluginUserSettings,
} from "@/api/plugins-api";

beforeEach(() => {
  forgetPluginUserSettings();
  rbacApi.get.mockReset();
  rbacApi.put.mockReset();
  rbacApi.get.mockResolvedValue({ data: { values: { columns: 3 } } });
  rbacApi.put.mockResolvedValue({ data: { values: { columns: 4 } } });
});

it("sends one request when every row asks at once", async () => {
  const all = await Promise.all(
    Array.from({ length: 25 }, () => getPluginUserSettings("host-metrics")),
  );
  expect(rbacApi.get).toHaveBeenCalledTimes(1);
  expect(all[24]).toEqual({ columns: 3 });
  all[0].columns = 9;
  expect(await getPluginUserSettings("host-metrics")).toEqual({ columns: 3 });
});

it("reads again after a save or a sign out", async () => {
  await getPluginUserSettings("host-metrics");
  await updatePluginUserSettings("host-metrics", { columns: 4 });
  await getPluginUserSettings("host-metrics");
  expect(rbacApi.get).toHaveBeenCalledTimes(2);
  forgetPluginUserSettings();
  await getPluginUserSettings("host-metrics");
  expect(rbacApi.get).toHaveBeenCalledTimes(3);
});

it("keeps each plugin's settings apart", async () => {
  await getPluginUserSettings("host-metrics");
  await getPluginUserSettings("docker");
  expect(rbacApi.get).toHaveBeenCalledTimes(2);
});
