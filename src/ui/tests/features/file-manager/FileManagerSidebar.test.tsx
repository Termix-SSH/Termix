import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  listSSHFiles: vi.fn(),
}));

vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  listSSHFiles: mocks.listSSHFiles,
  resolveSSHPath: async () => "/home/alice",
}));
vi.mock("@/features/file-manager/api/file-manager-data-api", () => ({
  getRecentFiles: async () => [],
  getPinnedFiles: async () => [],
  getFolderShortcuts: async () => [],
  removeRecentFile: vi.fn(),
  removePinnedFile: vi.fn(),
  removeFolderShortcut: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/surface/surface-scope", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => vi.fn(),
}));

const { FileManagerSidebar } =
  await import("@/features/file-manager/FileManagerSidebar");

const dir = (name: string) => ({
  name,
  path: `/${name}`,
  type: "directory",
});

afterEach(cleanup);

describe("FileManagerSidebar", () => {
  it("opens Home at the home path reported by the session", async () => {
    mocks.listSSHFiles.mockResolvedValue({ files: [] });
    const navigate = vi.fn();
    render(
      <FileManagerSidebar
        currentHost={{ id: 1 } as never}
        currentPath="/home/alice"
        onPathChange={navigate}
        sshSessionId="s1"
      />,
    );
    const home = screen.getByText("fileManager.home").closest("button")!;
    await waitFor(() => expect(home.dataset.selected).toBe("true"));
    fireEvent.click(home);
    expect(navigate).toHaveBeenCalledWith("/home/alice");
  });

  it("drops a deleted folder from the tree on refresh", async () => {
    mocks.listSSHFiles.mockResolvedValue({ files: [dir("keep"), dir("gone")] });
    const props = {
      currentHost: { id: 1, name: "h", ip: "h" } as never,
      currentPath: "/",
      onPathChange: vi.fn(),
      sshSessionId: "s1",
    };
    const view = render(<FileManagerSidebar {...props} refreshTrigger={0} />);
    expect(await screen.findByText("gone")).toBeTruthy();

    mocks.listSSHFiles.mockResolvedValue({ files: [dir("keep")] });
    view.rerender(<FileManagerSidebar {...props} refreshTrigger={1} />);
    await waitFor(() => expect(screen.queryByText("gone")).toBeNull());
    expect(screen.getByText("keep")).toBeTruthy();
  });

  it("shows a link to a folder in the tree", async () => {
    mocks.listSSHFiles.mockResolvedValue({
      files: [
        dir("etc"),
        {
          name: "mylink",
          path: "/mylink",
          type: "link",
          linkTargetType: "directory",
        },
        {
          name: "file-link",
          path: "/file-link",
          type: "link",
          linkTargetType: "file",
        },
      ],
    });
    render(
      <FileManagerSidebar
        currentHost={{ id: 1, name: "h", ip: "h" } as never}
        currentPath="/"
        onPathChange={vi.fn()}
        sshSessionId="s2"
        refreshTrigger={0}
      />,
    );
    expect(await screen.findByText("mylink")).toBeTruthy();
    expect(screen.queryByText("file-link")).toBeNull();
  });

  it("loads every level down to a deep folder", async () => {
    const tree: Record<string, unknown[]> = {
      "/": [
        {
          name: "mylink",
          path: "/mylink",
          type: "link",
          linkTargetType: "directory",
        },
      ],
      "/mylink": [{ name: "sub", path: "/mylink/sub", type: "directory" }],
      "/mylink/sub": [
        { name: "deep", path: "/mylink/sub/deep", type: "directory" },
      ],
    };
    mocks.listSSHFiles.mockImplementation(async (_s: string, path: string) => ({
      files: tree[path] ?? [],
    }));
    render(
      <FileManagerSidebar
        currentHost={{ id: 1, name: "h", ip: "h" } as never}
        currentPath="/mylink/sub/deep"
        onPathChange={vi.fn()}
        sshSessionId="s3"
        refreshTrigger={0}
      />,
    );
    expect(await screen.findByText("deep")).toBeTruthy();
    expect(mocks.listSSHFiles).toHaveBeenCalledWith("s3", "/mylink");
    expect(mocks.listSSHFiles).toHaveBeenCalledWith("s3", "/mylink/sub");
  });
});
