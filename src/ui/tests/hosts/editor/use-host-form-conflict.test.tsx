import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  update: vi.fn(),
  load: vi.fn(),
  plugin: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/api/admin-user-data-api", () => ({
  getHostForEdit: h.load,
  adminCreateUserHost: vi.fn(),
  adminUpdateUserHost: vi.fn(),
}));
vi.mock("@/api/ssh-host-management-api", () => ({
  createSSHHost: vi.fn(),
  updateSSHHost: h.update,
}));
vi.mock("@/api/host-defaults-api", () => ({
  resolveHostDefaults: vi.fn(async () => ({})),
}));
vi.mock("@/api/plugins-api", () => ({ updatePluginHostSettings: h.plugin }));
vi.mock("@/hooks/use-installed-plugins", () => ({
  useInstalledPlugins: () => [],
}));
vi.mock("@/hosts/editor/host-part-text", () => ({
  hostPartLabel: (_t: unknown, _plugins: unknown, part: string) => part,
}));

import { useHostForm } from "@/hosts/editor/use-host-form";
import { sshHostToHost } from "@/sidebar/HostManagerData";

const row = {
  id: 1,
  name: "web",
  ip: "10.0.0.1",
  port: 22,
  username: "root",
  authType: "password",
  hasPassword: true,
  notes: "",
  defaultOverrides: { core: [] },
};
const listed = sshHostToHost(row as never);

function refuseOnce(changed: string[], current: object) {
  h.update.mockRejectedValueOnce({
    response: {
      data: {
        code: "EDIT_CONFLICT",
        changed,
        current: { ...row, ...current, editVersion: "v2" },
      },
    },
  });
}
async function open() {
  const hook = renderHook(() => useHostForm({ host: listed }));
  await waitFor(() => expect(h.load).toHaveBeenCalled());
  await act(async () => {});
  return hook;
}

beforeEach(() => {
  vi.clearAllMocks();
  h.load.mockImplementation(async () => ({ ...row, editVersion: "v1" }));
  h.update.mockImplementation(async (_id: number, data: object) => ({
    ...row,
    ...data,
  }));
});

describe("saving a host two people edit", () => {
  it("shows the host as it is now, not as an old list has it", async () => {
    h.load.mockResolvedValue({ ...row, notes: "newer", editVersion: "v1" });
    const { result } = await open();
    expect(result.current.form.notes).toBe("newer");
    expect(result.current.dirty).toBe(false);
  });

  it("merges different fields and names them", async () => {
    const { result } = await open();
    act(() => result.current.setField("name", "mine"));
    refuseOnce(["notes"], { notes: "theirs" });
    h.load.mockResolvedValue({ ...row, name: "mine", notes: "theirs" });
    await act(async () => {
      expect(await result.current.save()).toBeTruthy();
    });
    expect(h.update.mock.calls.map((call) => call[1])).toMatchObject([
      { name: "mine", notes: "", editVersion: "v1" },
      { name: "mine", notes: "theirs", editVersion: "v2" },
    ]);
    expect(h.toast.success).toHaveBeenCalledWith("hosts.hostUpdated", {
      description: "editConflict.merged",
    });
    expect(result.current.form.notes).toBe("theirs");
  });

  it("asks about the same field, and saves nothing on cancel", async () => {
    const { result } = await open();
    act(() => result.current.setField("name", "mine"));
    refuseOnce(["name"], { name: "theirs" });
    let saving: Promise<unknown>;
    act(() => {
      saving = result.current.save();
    });
    await waitFor(() => expect(result.current.conflict).toBeTruthy());
    expect(result.current.conflict?.parts).toEqual(["name"]);
    act(() => result.current.conflict!.answer(null));
    await act(async () => {
      expect(await saving).toBeNull();
    });
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(result.current.form.name).toBe("mine");
    expect(result.current.dirty).toBe(true);

    refuseOnce(["name"], { name: "theirs" });
    act(() => {
      saving = result.current.save();
    });
    await waitFor(() => expect(result.current.conflict).toBeTruthy());
    act(() => result.current.conflict!.answer(["name"]));
    await act(async () => {
      expect(await saving).toBeTruthy();
    });
    expect(h.update.mock.lastCall?.[1]).toMatchObject({ name: "theirs" });
  });

  it("still notices a change when the host could not be read again", async () => {
    h.load.mockRejectedValue(new Error("offline"));
    const { result } = await open();
    act(() => result.current.setField("name", "mine"));
    await act(async () => void (await result.current.save()));
    expect(h.update.mock.calls[0][1]).toMatchObject({ editVersion: {} });
  });
});

describe("the plugin settings of a host", () => {
  const settings = { incus: { enableIncus: false, protected: "" } };
  beforeEach(() => {
    h.load.mockImplementation(async () => ({
      ...row,
      pluginSettings: settings,
      editVersion: "v1",
    }));
    h.plugin.mockImplementation(async (_id, _host, values) => values);
  });

  it("are only sent when they changed, an admin's field stays out", async () => {
    const hook = await open();
    act(() => hook.result.current.setField("name", "mine"));
    await act(async () => void (await hook.result.current.save()));
    expect(h.plugin).not.toHaveBeenCalled();
    act(() =>
      hook.result.current.setField("pluginSettings", {
        incus: { enableIncus: true, protected: "" },
      }),
    );
    await act(async () => void (await hook.result.current.save()));
    expect(h.plugin.mock.calls).toEqual([["incus", 1, { enableIncus: true }]]);
  });
});
