import { beforeEach, describe, expect, it, vi } from "vitest";

const rbacApi = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const announce = vi.hoisted(() => vi.fn());

vi.mock("@/main-axios", () => ({ rbacApi }));
vi.mock("@/lib/change-events", () => ({
  pluginsChanged: { notify: announce },
}));

import {
  getAfterUpdate,
  restoreOldPlugin,
  uploadOldPluginsFile,
} from "@/api/plugins-after-update-api";

beforeEach(() => {
  rbacApi.get.mockReset();
  rbacApi.post.mockReset();
  announce.mockReset();
});

describe("plugins after update api", () => {
  it("reads the view, or null when there is none", async () => {
    rbacApi.get.mockResolvedValueOnce({
      data: { afterUpdate: { plugins: [] } },
    });
    expect(await getAfterUpdate()).toEqual({ plugins: [] });
    rbacApi.get.mockResolvedValueOnce({ data: { afterUpdate: null } });
    expect(await getAfterUpdate()).toBeNull();
    expect(rbacApi.get).toHaveBeenCalledWith("/plugins/after-update");
  });

  it("brings one back and tells the loader either way", async () => {
    rbacApi.post.mockResolvedValueOnce({
      data: { plugin: { id: "notes", status: "back" } },
    });
    expect(await restoreOldPlugin("notes")).toEqual({
      id: "notes",
      status: "back",
    });
    expect(rbacApi.post).toHaveBeenCalledWith(
      "/plugins/after-update/notes/restore",
    );
    rbacApi.post.mockRejectedValueOnce(new Error("nope"));
    await expect(restoreOldPlugin("notes")).rejects.toThrow("nope");
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it("sends the file as raw bytes with no time limit", async () => {
    rbacApi.post.mockResolvedValueOnce({ data: { packages: 57 } });
    const file = new Blob(["tar"]);
    expect(await uploadOldPluginsFile(file)).toBe(57);
    expect(rbacApi.post).toHaveBeenCalledWith(
      "/plugins/after-update/file",
      file,
      {
        headers: { "Content-Type": "application/octet-stream" },
        timeout: 0,
      },
    );
  });
});
