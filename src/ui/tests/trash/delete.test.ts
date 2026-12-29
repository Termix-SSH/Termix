import type { ConfirmOptions } from "@/components/surface/surface-hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Credential, Host } from "@/types/ui-types";

const m = vi.hoisted(() => ({
  days: vi.fn(),
  restore: vi.fn(),
  host: vi.fn(),
  folder: vi.fn(),
  credential: vi.fn(),
  hostsChanged: vi.fn(),
  credentialsChanged: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  t: (key: string, options?: { count?: number; name?: string }) =>
    [key, options?.name, options?.count]
      .filter((part) => part !== undefined)
      .join(":"),
}));
vi.mock("@/api/trash-api", () => ({
  getTrash: m.days,
  restoreTrash: m.restore,
}));
vi.mock("@/api/ssh-host-management-api", () => ({ deleteSSHHost: m.host }));
vi.mock("@/api/credentials-api", () => ({
  deleteAllHostsInFolder: m.folder,
  deleteCredential: m.credential,
}));
vi.mock("@/lib/change-events", () => ({
  hostsChanged: { notify: m.hostsChanged },
  credentialsChanged: { notify: m.credentialsChanged },
}));

import {
  askDeleteForUser,
  deleteCredentials,
  deleteHostFolder,
  deleteHosts,
} from "@/trash/delete";

const web = { id: "1", name: "web", ip: "10.0.0.1" } as Host;
const db = { id: "2", name: "", ip: "10.0.0.2" } as Host;
const login = { id: "7", name: "root" } as Credential;

let asked: ConfirmOptions | null = null;
const yes = async (options: ConfirmOptions) => {
  asked = options;
  return true;
};
const forGood = async (options: ConfirmOptions) => {
  options.checkbox?.onChange?.(true);
  return true;
};
const undo = async () => {
  const [, options] = m.toast.success.mock.calls[0];
  m.toast.success.mockClear();
  options.action.onClick();
  await vi.waitFor(() => expect(m.hostsChanged).toHaveBeenCalledTimes(2));
  await Promise.resolve();
};

beforeEach(() => {
  vi.clearAllMocks();
  asked = null;
  m.days.mockResolvedValue({ days: 30, items: [] });
  m.host.mockImplementation(async (id: number) => ({ trashId: id + 100 }));
  m.folder.mockResolvedValue({ trashId: 55 });
  m.credential.mockResolvedValue({ trashId: 77 });
  m.restore.mockImplementation(async (_area: string, id: number) => ({
    name: `item ${id}`,
    notes: [],
  }));
});

describe("deleting into the trash", () => {
  it("says how long the host is kept and offers Delete for good", async () => {
    expect(await deleteHosts(yes, [web])).toBe(true);
    expect(asked).toMatchObject({
      title: "hosts.deleteHostConfirm:web",
      description: "trash.kept:30",
      checkbox: { label: "trash.forGood", checkedDescription: "trash.gone" },
    });
    expect(m.host).toHaveBeenCalledWith(1, { forGood: false });
    expect(m.hostsChanged).toHaveBeenCalledTimes(1);
  });

  it("brings hosts back with Undo, last deleted first", async () => {
    await deleteHosts(yes, [web, db]);
    await undo();
    expect(m.restore.mock.calls).toEqual([
      ["hosts", 102],
      ["hosts", 101],
    ]);
    expect(m.toast.success).toHaveBeenCalledWith("trash.restored:2");
  });

  it("says once what did not come back", async () => {
    m.restore.mockResolvedValue({
      name: "web",
      notes: ["shares", "credential"],
    });
    await deleteHosts(yes, [web, db]);
    await undo();
    expect(m.toast.warning).toHaveBeenCalledWith(
      "trash.restored:2",
      expect.objectContaining({
        description: "trash.note.shares trash.note.credential",
      }),
    );
  });

  it("says when Undo fails", async () => {
    m.restore.mockRejectedValue(new Error("gone"));
    await deleteHosts(yes, [web]);
    await undo();
    expect(m.toast.success).not.toHaveBeenCalled();
    expect(m.toast.error).toHaveBeenCalledWith("trash.restoreFailed:1");
  });

  it("has no Undo for Delete for good", async () => {
    m.host.mockResolvedValue({ trashId: null });
    await deleteHosts(forGood, [web]);
    expect(m.host).toHaveBeenCalledWith(1, { forGood: true });
    expect(m.toast.success).toHaveBeenCalledWith(
      "hosts.deletedHost:web",
      undefined,
    );
  });

  it.each([
    ["the trash is off", () => m.days.mockResolvedValue({ days: 0 })],
    ["the server cannot say", () => m.days.mockRejectedValue(new Error())],
  ])("warns that it cannot be undone when %s", async (_name, prepare) => {
    prepare();
    await deleteHosts(yes, [web]);
    expect(asked?.description).toBe("trash.gone");
    expect(asked?.checkbox).toBeUndefined();
  });

  it("deletes nothing on a no or an empty list", async () => {
    expect(await deleteHosts(async () => false, [web])).toBe(false);
    expect(await deleteHosts(yes, [])).toBe(false);
    expect(m.host).not.toHaveBeenCalled();
    expect(m.hostsChanged).not.toHaveBeenCalled();
  });

  it("carries on past a host that fails", async () => {
    m.host.mockRejectedValueOnce(new Error("no"));
    await deleteHosts(yes, [web, db]);
    expect(m.toast.success).toHaveBeenCalledWith(
      "hosts.deletedCount:1",
      expect.anything(),
    );
    expect(m.toast.error).toHaveBeenCalledWith("hosts.failedToDeleteCount:1");
  });

  it("restores a folder and a credential as one item each", async () => {
    await deleteHostFolder(yes, { path: "a / b", name: "b", hosts: 4 });
    expect(asked?.title).toBe("trash.deleteFolder:b:4");
    expect(m.folder).toHaveBeenCalledWith("a / b", { forGood: false });
    await undo();
    expect(m.restore).toHaveBeenCalledWith("hosts", 55);

    vi.clearAllMocks();
    await deleteCredentials(yes, [login]);
    expect(m.credentialsChanged).toHaveBeenCalledTimes(1);
    await undo();
    expect(m.restore).toHaveBeenCalledWith("credentials", 77);
  });

  it("tells an admin whose trash it goes to", async () => {
    expect(await askDeleteForUser(yes, "hosts", "Delete?", "bob")).toEqual({
      forGood: false,
    });
    expect(asked?.description).toBe("trash.userKept:30");
    expect(
      await askDeleteForUser(async () => false, "hosts", "Delete?", "bob"),
    ).toBeNull();
  });
});
