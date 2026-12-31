import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  open: vi.fn(),
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/registry/shell-bridge", () => ({
  captureWorkspace: mocks.capture,
  openWorkspace: mocks.open,
}));

import { createWorkspaceActions } from "@/features/saved-workspaces/actions";
import {
  validateOpenWorkspace,
  workspaceIdOf,
} from "@/features/saved-workspaces/open-workspace-binding";

const payload = { version: 2, tabs: [{ slotId: "a" }], activeSlotId: null };
const api = {
  get: vi.fn(),
  post: vi.fn(async () => ({ data: {} })),
  put: vi.fn(async () => ({ data: {} })),
  delete: vi.fn(),
};
const actions = createWorkspaceActions({
  api,
  t: (key: string, values?: object) =>
    values ? `${key} ${Object.values(values).join(" ")}` : key,
} as never);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.capture.mockResolvedValue({ payload, skipped: [] });
  mocks.open.mockResolvedValue({ skipped: [] });
});

describe("saving", () => {
  it("saves a new one or over an old one", async () => {
    await actions.saveOpenTabs({ name: "A" });
    expect(api.post).toHaveBeenCalledWith("/", { name: "A", payload });
    await actions.saveOpenTabs({ id: 3 });
    expect(api.put).toHaveBeenCalledWith("/3", { payload });
    expect(mocks.toast.success).toHaveBeenCalledTimes(2);
  });

  it("names the tabs it left out", async () => {
    mocks.capture.mockResolvedValue({ payload, skipped: ["quick", "page"] });
    await actions.saveOpenTabs({ name: "A" });
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "savedWithout",
      expect.objectContaining({ description: "savedWithoutWhy quick, page" }),
    );
  });

  it("does not save nothing", async () => {
    mocks.capture.mockResolvedValue({
      payload: { ...payload, tabs: [] },
      skipped: [],
    });
    await expect(actions.saveOpenTabs({ name: "A" })).rejects.toThrow(
      "nothingOpen",
    );
    expect(api.post).not.toHaveBeenCalled();
  });

  it("passes on why the server refused", async () => {
    api.post.mockRejectedValueOnce({
      response: { data: { error: "You can save up to 100 workspaces" } },
    });
    await expect(actions.saveOpenTabs({ name: "A" })).rejects.toThrow(
      "You can save up to 100 workspaces",
    );
  });
});

describe("opening", () => {
  it("names what did not open", async () => {
    api.get.mockResolvedValue({ data: { id: 1, name: "A", payload } });
    mocks.open.mockResolvedValue({ skipped: ["old-1", "Notes"] });
    expect(await actions.open(1)).toBe(true);
    expect(mocks.open).toHaveBeenCalledWith(payload, {
      name: "A",
      replace: true,
    });
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      "openedWithout A",
      expect.objectContaining({ description: "openedWithoutWhy old-1, Notes" }),
    );
  });

  it("stays quiet when the user kept the open tabs", async () => {
    api.get.mockResolvedValue({ data: { id: 1, name: "A", payload } });
    mocks.open.mockResolvedValue(null);
    expect(await actions.open(1)).toBe(false);
    expect(mocks.toast.warning).not.toHaveBeenCalled();
  });

  it("says when one is gone", async () => {
    api.get.mockRejectedValue(new Error("404"));
    expect(await actions.open(1)).toBe(false);
    expect(mocks.toast.error).toHaveBeenCalledWith("openFailed");
  });

  it("finds the start workspace by its sync id", async () => {
    api.get.mockImplementation(async (url: string) =>
      url === "/"
        ? { data: [{ id: 7, syncId: "abc" }] }
        : { data: { id: 7, name: "A", payload } },
    );
    await actions.openBySyncId("nope");
    expect(mocks.open).not.toHaveBeenCalled();
    await actions.openBySyncId("abc");
    expect(api.get).toHaveBeenLastCalledWith("/7");
    expect(mocks.open).toHaveBeenCalledOnce();
  });
});

it("needs a workspace before a key can be saved", () => {
  const action = { type: "openWorkspace", workspaceId: "12" };
  expect(workspaceIdOf(action)).toBe("12");
  expect(validateOpenWorkspace(action)).toBeNull();
  expect(validateOpenWorkspace({ type: "openWorkspace" })).toBe(
    "keybindings.required",
  );
});
