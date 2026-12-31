import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  listSSHFiles: vi.fn(),
  getRecentFiles: vi.fn(async (_hostId: number) => [] as object[]),
  removeRecentFile: vi.fn(),
}));

vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  listSSHFiles: mocks.listSSHFiles,
  resolveSSHPath: async () => "/home/alice",
}));
vi.mock("@/features/file-manager/api/file-manager-data-api", () => ({
  getRecentFiles: mocks.getRecentFiles,
  getPinnedFiles: async () => [],
  getFolderShortcuts: async () => [],
  removeRecentFile: mocks.removeRecentFile,
  removePinnedFile: vi.fn(),
  removeFolderShortcut: vi.fn(),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => async () => true,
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

  const host = { id: 1, name: "h", ip: "h" } as never;
  const folder = (path: string) => ({
    name: path.split("/").pop()!,
    path,
    type: "directory",
  });
  const listing =
    (tree: Record<string, string[]>) =>
    async (_session: string, path: string) => ({
      files: (tree[path] ?? []).map(folder),
    });

  it("tells apart folders whose paths only differ by a slash", async () => {
    mocks.listSSHFiles.mockImplementation(
      listing({
        "/": ["/x", "/x-y"],
        "/x": ["/x/y-z"],
        "/x-y": ["/x-y/z"],
      }),
    );
    const navigate = vi.fn();
    render(
      <FileManagerSidebar
        currentHost={host}
        currentPath="/"
        onPathChange={navigate}
        sshSessionId="s1"
      />,
    );
    fireEvent.click(await screen.findByText("x"));
    fireEvent.click(await screen.findByText("x-y"));
    await screen.findByText("y-z");
    fireEvent.click(await screen.findByText("z"));
    expect(navigate).toHaveBeenLastCalledWith("/x-y/z");
  });

  it("loads a folder opened with the right arrow", async () => {
    mocks.listSSHFiles.mockImplementation(
      listing({ "/": ["/srv"], "/srv": ["/srv/www"] }),
    );
    const navigate = vi.fn();
    render(
      <FileManagerSidebar
        currentHost={host}
        currentPath="/"
        onPathChange={navigate}
        sshSessionId="s1"
      />,
    );
    const row = (await screen.findByText("srv")).closest<HTMLElement>(
      "[data-id]",
    )!;
    const tree = screen.getByRole("tree");
    fireEvent.focus(tree);
    fireEvent.focus(row);
    fireEvent.keyDown(row, { key: "ArrowRight" });
    expect(await screen.findByText("www")).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("ignores a late listing from the session before", async () => {
    let answerOld: (value: unknown) => void = () => {};
    mocks.listSSHFiles.mockImplementation((session: string) =>
      session === "s1"
        ? new Promise((resolve) => (answerOld = resolve))
        : Promise.resolve({ files: [folder("/new")] }),
    );
    const props = {
      currentHost: host,
      currentPath: "/",
      onPathChange: vi.fn(),
    };
    const view = render(<FileManagerSidebar {...props} sshSessionId="s1" />);
    view.rerender(<FileManagerSidebar {...props} sshSessionId="s2" />);
    expect(await screen.findByText("new")).toBeTruthy();
    await act(async () => answerOld({ files: [folder("/old")] }));
    expect(screen.queryByText("old")).toBeNull();
  });

  it("clears every recent file, not only the ones shown", async () => {
    const entry = (i: number) => ({ id: i, name: `f${i}`, path: `/f${i}` });
    let stored = Array.from({ length: 23 }, (_, i) => entry(i));
    mocks.getRecentFiles.mockImplementation(async () => stored.slice(0, 20));
    mocks.removeRecentFile.mockImplementation(async (_host, path: string) => {
      stored = stored.filter((file) => file.path !== path);
    });
    mocks.listSSHFiles.mockResolvedValue({ files: [] });
    render(
      <FileManagerSidebar
        currentHost={host}
        currentPath="/"
        onPathChange={vi.fn()}
        sshSessionId="s1"
      />,
    );
    fireEvent.contextMenu(await screen.findByText("f0"));
    fireEvent.click(await screen.findByText("fileManager.clearAllRecentFiles"));
    await waitFor(() => expect(stored).toHaveLength(0));
  });
});
