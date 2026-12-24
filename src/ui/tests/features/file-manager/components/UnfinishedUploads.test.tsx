import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  same: vi.fn(),
  confirm: vi.fn(async () => true),
  t: (key: string) => key,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/app-api", () => ({ useTranslation: () => ({ t: m.t }) }));
vi.mock("@/components/surface/surface-scope", () => ({
  InlineView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/features/file-manager/api/resumable-upload", () => ({
  listUnfinishedUploads: m.list,
  deleteUnfinishedUpload: m.remove,
  isSameFile: m.same,
}));

import UnfinishedUploads from "@/features/file-manager/components/UnfinishedUploads";

const upload = {
  id: "u1",
  directory: "/data",
  name: "big.iso",
  size: 100,
  modified: 1,
  fingerprint: "f",
  sent: 40,
  updatedAt: "2026-12-01T10:00:00Z",
};
const onClose = vi.fn();
const onContinue = vi.fn();

async function show() {
  const view = render(
    <UnfinishedUploads
      sessionId="s1"
      onClose={onClose}
      onContinue={onContinue}
    />,
  );
  await waitFor(() => expect(m.list).toHaveBeenCalledWith("s1"));
  return view.container.querySelector<HTMLInputElement>("input[type=file]")!;
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.list.mockResolvedValue([upload]);
  m.remove.mockResolvedValue(undefined);
  m.same.mockResolvedValue(true);
  m.confirm.mockResolvedValue(true);
});

describe("UnfinishedUploads", () => {
  it("goes on with the same file", async () => {
    const input = await show();
    fireEvent.click(await screen.findByText("fileManager.uploads.continue"));
    const file = new File(["x"], "big.iso");
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(onContinue).toHaveBeenCalledWith(file, "/data"));
    expect(onClose).toHaveBeenCalled();
  });

  it("refuses another file", async () => {
    m.same.mockResolvedValue(false);
    const input = await show();
    fireEvent.click(await screen.findByText("fileManager.uploads.continue"));
    fireEvent.change(input, { target: { files: [new File(["x"], "b")] } });
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "fileManager.uploads.otherFile",
      ),
    );
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("deletes one after asking", async () => {
    await show();
    fireEvent.contextMenu(await screen.findByText("big.iso"));
    m.list.mockResolvedValue([]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "fileManager.uploads.delete" }),
    );
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith("s1", "u1"));
    expect(await screen.findByText("fileManager.uploads.empty")).toBeTruthy();
  });

  it("keeps one when the answer is no", async () => {
    m.confirm.mockResolvedValue(false);
    await show();
    fireEvent.contextMenu(await screen.findByText("big.iso"));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "fileManager.uploads.delete" }),
    );
    await waitFor(() => expect(m.confirm).toHaveBeenCalled());
    expect(m.remove).not.toHaveBeenCalled();
  });

  it("says when the list can't be loaded", async () => {
    m.list.mockRejectedValue(new Error("no"));
    await show();
    await waitFor(() =>
      expect(m.toast.error).toHaveBeenCalledWith(
        "fileManager.uploads.loadFailed",
      ),
    );
    expect(await screen.findByText("fileManager.uploads.empty")).toBeTruthy();
  });
});
