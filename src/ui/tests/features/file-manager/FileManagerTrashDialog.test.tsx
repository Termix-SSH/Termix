import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const m = vi.hoisted(() => ({
  get: vi.fn(),
  restore: vi.fn(),
  remove: vi.fn(),
  empty: vi.fn(),
  retention: vi.fn(),
  confirm: vi.fn(async () => true),
  t: (key: string) => key,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: m.t }),
}));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div>{children}</div> : null,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  getSSHTrash: m.get,
  restoreSSHTrashItem: m.restore,
  permanentlyDeleteSSHTrashItem: m.remove,
  emptySSHTrash: m.empty,
  updateSSHTrashRetention: m.retention,
}));

import { FileManagerTrashDialog } from "@/features/file-manager/FileManagerTrashDialog";

const items = [
  {
    id: "1",
    name: "a.txt",
    originalPath: "/home/a.txt",
    deletedAt: "2026-12-01T10:00:00Z",
  },
  {
    id: "2",
    name: "b.txt",
    originalPath: "/home/b.txt",
    deletedAt: "2026-12-02T10:00:00Z",
  },
];

const onChanged = vi.fn();

function show(sessionId: string | null = "s1") {
  return render(
    <FileManagerTrashDialog
      open
      onOpenChange={() => {}}
      sessionId={sessionId}
      onChanged={onChanged}
    />,
  );
}

function deleteFile(name: string) {
  fireEvent.contextMenu(screen.getByText(name));
  fireEvent.click(
    screen.getByRole("menuitem", {
      name: "fileManager.trashDeletePermanently",
    }),
  );
}

beforeEach(() => {
  for (const fn of [m.get, m.restore, m.remove, m.empty, m.retention])
    fn.mockReset().mockResolvedValue(undefined);
  m.get.mockResolvedValue({
    items,
    retentionDays: 14,
    canManageRetention: true,
  });
  m.confirm.mockReset().mockResolvedValue(true);
  m.toast.success.mockReset();
  m.toast.error.mockReset();
  onChanged.mockReset();
});

describe("FileManagerTrashDialog", () => {
  it("lists trash, restores and deletes items", async () => {
    show();
    expect(await screen.findByText("a.txt")).toBeTruthy();
    const path = screen.getByText("/home/b.txt");
    const list = screen.getByRole("group", { name: "fileManager.trash" });
    expect(list.classList.contains("bg-field")).toBe(true);
    expect(
      path.closest("[data-slot=list-row]")?.querySelector("time")?.dateTime,
    ).toBe(items[1].deletedAt);

    fireEvent.click(screen.getAllByText("fileManager.trashRestore")[0]);
    await waitFor(() => expect(screen.queryByText("a.txt")).toBeNull());
    expect(m.restore).toHaveBeenCalledWith("s1", "1");
    expect(onChanged).toHaveBeenCalled();

    deleteFile("b.txt");
    await waitFor(() => expect(screen.queryByText("b.txt")).toBeNull());
    expect(m.remove).toHaveBeenCalledWith("s1", "2");
    expect(screen.getByText("fileManager.trashEmpty")).toBeTruthy();
  });

  it("keeps items when a delete is cancelled and reports failures", async () => {
    m.confirm.mockResolvedValue(false);
    show();
    await screen.findByText("a.txt");
    deleteFile("a.txt");
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.remove).not.toHaveBeenCalled();

    m.confirm.mockResolvedValue(true);
    m.remove.mockRejectedValue(new Error("x"));
    deleteFile("a.txt");
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "fileManager.trashDeleteFailed",
      ),
    );

    m.restore.mockRejectedValue(new Error("x"));
    fireEvent.click(screen.getAllByText("fileManager.trashRestore")[0]);
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "fileManager.trashRestoreFailed",
      ),
    );
    expect(screen.getByText("a.txt")).toBeTruthy();
  });

  it("empties the trash after asking", async () => {
    show();
    await screen.findByText("a.txt");
    m.confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByText("fileManager.trashEmptyAction"));
    await waitFor(() => expect(m.confirm).toHaveBeenCalledTimes(1));
    expect(m.empty).not.toHaveBeenCalled();

    m.empty.mockRejectedValueOnce(new Error("x"));
    fireEvent.click(screen.getByText("fileManager.trashEmptyAction"));
    await waitFor(() => expect(m.toast.error).toHaveBeenCalled());

    fireEvent.click(screen.getByText("fileManager.trashEmptyAction"));
    await waitFor(() => expect(screen.queryByText("a.txt")).toBeNull());
    expect(m.empty).toHaveBeenCalledWith("s1");
    expect(m.toast.success).toHaveBeenCalledWith("fileManager.trashEmptied");
  });

  it("saves the retention days and skips out of range values", async () => {
    const { container } = show();
    await screen.findByText("a.txt");
    const input = container.querySelector(
      "input[type=number]",
    ) as HTMLInputElement;
    expect(input.value).toBe("14");

    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByText("common.save"));
    expect(m.retention).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "30" } });
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() => expect(m.retention).toHaveBeenCalledWith("s1", 30));
    expect(m.toast.success).toHaveBeenCalledWith(
      "fileManager.trashRetentionSaved",
    );

    m.retention.mockRejectedValue(new Error("x"));
    fireEvent.click(screen.getByText("common.save"));
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "fileManager.trashRetentionFailed",
      ),
    );
  });

  it("says when the trash cannot load and hides retention for others", async () => {
    m.get.mockRejectedValueOnce(new Error("x"));
    const { unmount } = show();
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith("fileManager.trashLoadFailed"),
    );
    unmount();

    m.get.mockResolvedValue({
      items: [],
      retentionDays: 7,
      canManageRetention: false,
    });
    const view = show();
    expect(await screen.findByText("fileManager.trashEmpty")).toBeTruthy();
    expect(view.container.querySelector("input[type=number]")).toBeNull();
    expect(
      (
        screen
          .getByText("fileManager.trashEmptyAction")
          .closest("button") as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("does nothing without a session", () => {
    show(null);
    expect(m.get).not.toHaveBeenCalled();
  });
});
