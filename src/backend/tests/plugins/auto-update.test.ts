import { beforeEach, describe, expect, it, vi } from "vitest";

const manage = vi.hoisted(() => ({
  isLinkedDesktop: vi.fn(async () => false),
  updateAllPlugins: vi.fn(),
}));
const list = vi.hoisted(() => vi.fn());
vi.mock("../../plugins/loaded.js", () => ({ loadedPlugins: () => ({ list }) }));
const syncCounts = vi.hoisted(() => vi.fn());
vi.mock("../../plugins/download-counts.js", () => ({
  syncDownloadCounts: syncCounts,
}));
const notify = vi.hoisted(() => ({ sendCoreAlert: vi.fn(async () => {}) }));

vi.mock("../../plugins/manage.js", () => manage);
vi.mock("../../notify/core-notify.js", () => notify);

import { runPluginAutoUpdate } from "../../plugins/auto-update.js";

beforeEach(() => {
  list.mockReturnValue([{ source: "user" }]);
  syncCounts.mockClear();
  manage.isLinkedDesktop.mockResolvedValue(false);
  manage.updateAllPlugins.mockReset();
  notify.sendCoreAlert.mockClear();
});

describe("runPluginAutoUpdate", () => {
  it("skips the registry when only built-in features are present", async () => {
    list.mockReturnValue([{ source: "builtin" }]);
    await runPluginAutoUpdate();
    expect(syncCounts).not.toHaveBeenCalled();
    expect(manage.updateAllPlugins).not.toHaveBeenCalled();
  });

  it("only touches plugins with auto-update on", async () => {
    manage.updateAllPlugins.mockResolvedValue({
      updated: [{ id: "docker", version: "1.1.0" }],
      needsReview: [],
      failed: [],
    });
    await runPluginAutoUpdate();
    expect(manage.updateAllPlugins).toHaveBeenCalledWith({
      userId: null,
      onlyAutoUpdate: true,
    });
    expect(notify.sendCoreAlert).not.toHaveBeenCalled();
  });

  it("alerts admins about an update that asks for more", async () => {
    manage.updateAllPlugins.mockResolvedValue({
      updated: [],
      needsReview: [{ id: "docker", capabilities: ["notify:send"] }],
      failed: [],
    });
    await runPluginAutoUpdate();
    expect(notify.sendCoreAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: "admins",
        dedupeKey: "plugin-review:docker:notify:send",
      }),
    );
  });

  it("alerts admins when a new version does not start", async () => {
    manage.updateAllPlugins.mockResolvedValue({
      updated: [],
      needsReview: [],
      failed: [
        { id: "docker", version: "1.2.0", error: "boom" },
        { id: "uptime", error: "Download failed" },
      ],
    });
    await runPluginAutoUpdate();
    expect(notify.sendCoreAlert).toHaveBeenCalledOnce();
    expect(notify.sendCoreAlert).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: "admins",
        body: expect.stringContaining("docker 1.2.0"),
      }),
    );
  });

  it("does nothing on a linked desktop", async () => {
    manage.isLinkedDesktop.mockResolvedValue(true);
    await runPluginAutoUpdate();
    expect(manage.updateAllPlugins).not.toHaveBeenCalled();
  });
});
