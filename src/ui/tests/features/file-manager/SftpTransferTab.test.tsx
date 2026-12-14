import type React from "react";
import { SurfaceScope } from "@/components/surface/surface-scope";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { toast } from "sonner";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SftpTransferTab } from "@/features/file-manager/SftpTransferTab";

const api = vi.hoisted(() => ({
  confirmBeforeTrash: undefined as boolean | undefined,
  addTransferRecent: vi.fn(),
  browseSSHDirectory: vi.fn(),
  changeSSHPermissions: vi.fn(),
  createSSHFolder: vi.fn(),
  deleteSSHItem: vi.fn(),
  ensureSSHSessionForHost: vi.fn(),
  getSSHHosts: vi.fn(),
  getTransferProgressPercent: vi.fn(() => undefined),
  renameSSHItem: vi.fn(),
  transferToHost: vi.fn(),
  cancelTransferToHost: vi.fn(),
  waitForTransfer: vi.fn(),
}));

vi.mock("@/features/file-manager/api/transfer-api", () => ({
  addTransferRecent: api.addTransferRecent,
  getTransferProgressPercent: api.getTransferProgressPercent,
  transferToHost: api.transferToHost,
  cancelTransferToHost: api.cancelTransferToHost,
}));

vi.mock("@/features/file-manager/api/hosts", () => ({
  getSSHHosts: api.getSSHHosts,
}));

vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  browseSSHDirectory: api.browseSSHDirectory,
  changeSSHPermissions: api.changeSSHPermissions,
  createSSHFolder: api.createSSHFolder,
  deleteSSHItem: api.deleteSSHItem,
  ensureSSHSessionForHost: api.ensureSSHSessionForHost,
  renameSSHItem: api.renameSSHItem,
}));

vi.mock("@/features/file-manager/lib/file-jobs", () => ({
  waitForTransfer: api.waitForTransfer,
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  useSettings: () => ({
    values: { confirmBeforeTrash: api.confirmBeforeTrash },
  }),
}));

// Core's Select2 is a popover; the plugin SDK test build used a plain select.
vi.mock("@/components/select2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/select2")>();
  return {
    ...actual,
    Select2: ({
      children,
      ...props
    }: React.SelectHTMLAttributes<HTMLSelectElement>) => (
      <select {...props}>{children}</select>
    ),
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.confirmBeforeTrash = undefined;
  api.getSSHHosts.mockResolvedValue([
    {
      id: 1,
      name: "prod",
      ip: "10.0.0.1",
      connectionType: "ssh",
      pluginSettings: {
        "file-manager": { enableFileManager: true, defaultPath: "/srv" },
      },
    },
    {
      id: 2,
      name: "backup",
      ip: "10.0.0.2",
      connectionType: "ssh",
      pluginSettings: {
        "file-manager": { enableFileManager: true, defaultPath: "/srv" },
      },
    },
  ]);
  api.ensureSSHSessionForHost.mockImplementation(async (host) => ({
    state: "ready",
    sessionId: String(host.id),
  }));
  api.browseSSHDirectory.mockImplementation(
    async (sessionId: string, path: string) => ({
      status: "ok",
      path,
      files: [
        {
          name: `remote-${sessionId}.txt`,
          type: "file",
          size: 24,
          modified: "2026-07-18T10:30:00.000Z",
        },
      ],
    }),
  );
  api.transferToHost.mockResolvedValue({ transferId: "transfer-1" });
  api.waitForTransfer.mockResolvedValue({
    transferId: "transfer-1",
    status: "success",
    phase: "transferring",
  });
});

async function selectHosts() {
  const selects = await screen.findAllByRole("combobox");
  fireEvent.change(selects[0], { target: { value: "1" } });
  fireEvent.change(selects[1], { target: { value: "2" } });
  await screen.findByText("remote-1.txt");
  await screen.findByText("remote-2.txt");
}

describe("SftpTransferTab", () => {
  it("opens the server login directory when no default path is configured", async () => {
    const hosts = await api.getSSHHosts();
    api.getSSHHosts.mockResolvedValue(
      hosts.map((host: object) => ({ ...host, pluginSettings: {} })),
    );
    api.browseSSHDirectory.mockImplementation(
      async (sessionId: string, path: string) => ({
        status: "ok",
        path: path === "." ? `/srv/home-${sessionId}` : path,
        files: [
          {
            name: `remote-${sessionId}.txt`,
            type: "file",
            path: `/srv/home-${sessionId}/remote-${sessionId}.txt`,
            size: 1,
          },
        ],
      }),
    );
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();
    await waitFor(() => {
      expect(api.browseSSHDirectory).toHaveBeenCalledWith("1", ".");
      expect(api.browseSSHDirectory).toHaveBeenCalledWith("2", ".");
    });
    expect(await screen.findByDisplayValue("/srv/home-1")).toBeTruthy();
    expect(await screen.findByDisplayValue("/srv/home-2")).toBeTruthy();
  });

  it("loads file manager-enabled hosts into both host pickers", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    const selects = await screen.findAllByRole("combobox");
    expect(selects).toHaveLength(2);
    expect(api.getSSHHosts).toHaveBeenCalled();
  });

  it("copies a source server file to the destination server via the context menu", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();

    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.copyToTarget"));

    await waitFor(() => {
      // A single file transfer sends the full destination path, filename
      // included, rather than just the directory. See #1304: sending a file on
      // its own used to drop it.
      expect(api.transferToHost).toHaveBeenCalledWith(
        "1",
        ["/srv/remote-1.txt"],
        "2",
        "/srv/remote-1.txt",
        false,
        "auto",
      );
    });
  });

  it("keeps the copy going on the server when the tab closes", async () => {
    api.waitForTransfer.mockReturnValue(new Promise(() => {}));
    const { unmount } = render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();
    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.copyToTarget"));
    await waitFor(() =>
      expect(api.waitForTransfer).toHaveBeenCalledWith("transfer-1"),
    );
    unmount();
    expect(api.cancelTransferToHost).not.toHaveBeenCalled();
    expect(toast.loading).not.toHaveBeenCalled();
  });

  it("records the destination as a transfer recent after a successful copy", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();

    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.copyToTarget"));

    await waitFor(() => {
      expect(api.addTransferRecent).toHaveBeenCalledWith(1, 2, "/srv", "/srv");
    });
  });

  it("blocks a same-host transfer where the destination is inside the source path", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    const selects = await screen.findAllByRole("combobox");
    fireEvent.change(selects[0], { target: { value: "1" } });
    fireEvent.change(selects[1], { target: { value: "1" } });
    const rows = await screen.findAllByText("remote-1.txt");

    // Destination pane starts at the same "/srv" listing as the source, so
    // browsing into the selected source file's own path (as if it were a
    // folder) makes the destination nested inside the source selection.
    const destPathInput = screen.getAllByDisplayValue("/srv")[1];
    fireEvent.change(destPathInput, {
      target: { value: "/srv/remote-1.txt" },
    });
    fireEvent.keyDown(destPathInput, { key: "Enter" });
    await waitFor(() =>
      expect(api.browseSSHDirectory).toHaveBeenCalledTimes(3),
    );

    fireEvent.contextMenu(rows[0]);
    await userEvent.click(screen.getByText("sftpTransfer.copyToTarget"));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "sftpTransfer.destinationInsideSource",
      );
    });
    expect(api.transferToHost).not.toHaveBeenCalled();
  });

  it("renames a remote file from the row context menu", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();

    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.rename"));
    const nameInput = screen.getByDisplayValue("remote-1.txt");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "renamed.txt");
    await userEvent.click(screen.getByText("sftpTransfer.save"));

    await waitFor(() => {
      expect(api.renameSSHItem).toHaveBeenCalledWith(
        "1",
        "/srv/remote-1.txt",
        "renamed.txt",
      );
    });
  });

  it("moves files to trash directly when confirmation is disabled", async () => {
    api.confirmBeforeTrash = false;
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();
    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.delete"));
    await waitFor(() =>
      expect(api.deleteSSHItem).toHaveBeenCalledWith(
        "1",
        "/srv/remote-1.txt",
        false,
      ),
    );
    expect(screen.queryByText("sftpTransfer.deleteSelectedItems")).toBeNull();
  });

  it("deletes a remote file after confirming", async () => {
    render(
      <SurfaceScope>
        <SftpTransferTab />
      </SurfaceScope>,
    );
    await selectHosts();

    fireEvent.contextMenu(screen.getByText("remote-1.txt"));
    await userEvent.click(screen.getByText("sftpTransfer.delete"));
    expect(api.deleteSSHItem).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    const buttons = within(dialog).getAllByRole("button");
    await userEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => {
      expect(api.deleteSSHItem).toHaveBeenCalledWith(
        "1",
        "/srv/remote-1.txt",
        false,
      );
    });
  });
});
