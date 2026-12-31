import { useEffect } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  FileManagerProps,
  FilesPaneState,
} from "@/features/file-manager/file-manager-types";
import type { FileItem } from "@/features/file-manager/host-types";
import { SftpTransferTab } from "@/features/file-manager/SftpTransferTab";

const state = vi.hoisted(() => ({
  hosts: [] as Record<string, unknown>[],
  mobile: false,
  electron: false,
  // What each fake Files view reports, by host id.
  panes: {} as Record<number, Partial<FilesPaneState>>,
  views: {} as Record<number, FileManagerProps>,
}));

const api = vi.hoisted(() => ({
  listFiles: vi.fn(),
  copyOnHost: vi.fn(),
  copyBetween: vi.fn(),
  makeFolder: vi.fn(),
  moveItem: vi.fn(),
  removeFolder: vi.fn(),
  addTransferRecent: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.name !== undefined ? `${key}:${String(values.name)}` : key,
    language: "en",
  }),
  useHosts: () => ({ hosts: state.hosts }),
}));

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => state.mobile }));

vi.mock("@/features/file-manager/lib/local-files", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/features/file-manager/lib/local-files")
  >()),
  isLocalFileBrowserAvailable: () => state.electron,
}));

vi.mock("@/features/file-manager/lib/pane-copy-api", () => ({
  paneCopyApi: {
    listFiles: api.listFiles,
    copyOnHost: api.copyOnHost,
    copyBetween: api.copyBetween,
    makeFolder: api.makeFolder,
    moveItem: api.moveItem,
    removeFolder: api.removeFolder,
  },
}));

vi.mock("@/features/file-manager/sync/FolderSync", () => ({
  default: (props: { localPath: string; remotePath: string }) => (
    <p>{`${props.localPath} > ${props.remotePath}`}</p>
  ),
}));

vi.mock("@/features/file-manager/api/transfer-api", () => ({
  addTransferRecent: api.addTransferRecent,
}));

vi.mock("sonner", () => ({
  toast: { error: api.toastError, info: api.toastInfo, success: vi.fn() },
}));

// A Files view that reports its folder and picked files through the link.
vi.mock("@/features/file-manager/FilesScreen.tsx", () => ({
  FileManager: (props: FileManagerProps) => {
    const id = Number(props.initialHost?.id);
    state.views[id] = props;
    useEffect(() => {
      props.link?.onState({
        hostId: id,
        sessionId: `s${id}`,
        path: `/home/h${id}`,
        selected: [],
        uploadLocal: vi.fn(),
        downloadToLocal: vi.fn(),
        ...state.panes[id],
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps -- reports again only for a new link target, like the real view
    }, [id, props.link?.onState]);
    return <div data-testid={`files-${id}`} />;
  },
}));

vi.mock("@/features/file-manager/LocalFilePane.tsx", () => ({
  LocalFilePane: (props: {
    onPathChange?: (path: string) => void;
    onSelectionChange?: (paths: string[]) => void;
  }) => {
    useEffect(() => {
      props.onPathChange?.("/local/dir");
      props.onSelectionChange?.(["/local/dir/up.txt"]);
      // eslint-disable-next-line react-hooks/exhaustive-deps -- once on mount, like the real pane
    }, []);
    return <div data-testid="local-pane" />;
  },
}));

const host = (id: number, name: string) => ({
  id: String(id),
  name,
  ip: `10.0.0.${id}`,
  port: 22,
  username: "u",
  folder: "",
  authType: "password",
});

const file = (path: string): FileItem => ({
  name: path.split("/").pop()!,
  path,
  type: "file",
});

const side = (which: "left" | "right") =>
  document.querySelector(`section[data-side="${which}"]`) as HTMLElement;

function saveSides(left: string, right: string) {
  localStorage.setItem("termix:sftp:sides", JSON.stringify({ left, right }));
}

function sendButton(which: "left" | "right", move: boolean) {
  return within(side(which)).getByRole<HTMLButtonElement>("button", {
    name: new RegExp(`^sftpTransfer.${move ? "move" : "copy"}Hint`),
  });
}

beforeEach(() => {
  localStorage.clear();
  state.hosts = [host(1, "alpha"), host(2, "beta")];
  state.mobile = false;
  state.electron = false;
  state.panes = {};
  state.views = {};
  for (const fn of Object.values(api)) fn.mockReset();
  api.listFiles.mockResolvedValue([]);
  api.copyOnHost.mockImplementation(async (_s, _o, _d, items: unknown[]) =>
    items.map(() => true),
  );
  api.copyBetween.mockResolvedValue("done");
  api.addTransferRecent.mockResolvedValue(undefined);
});

describe("SftpTransferTab", () => {
  it("asks for a source on each empty side and remembers the pick", async () => {
    render(<SftpTransferTab />);
    expect(side("left")).toBeTruthy();
    expect(side("right")).toBeTruthy();
    expect(screen.getAllByText("sftpTransfer.chooseSourceHint")).toHaveLength(
      2,
    );

    const picker = side("left").querySelector(
      '[data-slot="host-picker"]',
    ) as HTMLElement;
    fireEvent.click(within(picker).getByText("alpha"));
    expect(await screen.findByTestId("files-1")).toBeTruthy();
    expect(state.views[1].compact).toBe(true);
    expect(JSON.parse(localStorage.getItem("termix:sftp:sides")!)).toEqual({
      left: "host:1",
      right: "",
    });
  });

  it("drops a saved host that no longer exists", async () => {
    saveSides("host:1", "host:99");
    render(<SftpTransferTab />);
    expect(await screen.findByTestId("files-1")).toBeTruthy();
    expect(
      within(side("right")).getByText("sftpTransfer.chooseSourceHint"),
    ).toBeTruthy();
  });

  it("hides this computer on the web and offers it on desktop", async () => {
    const { unmount } = render(<SftpTransferTab />);
    expect(screen.queryAllByText("sftpTransfer.thisComputer")).toHaveLength(0);
    unmount();
    state.electron = true;
    render(<SftpTransferTab />);
    expect(
      screen.getAllByText("sftpTransfer.thisComputer").length,
    ).toBeGreaterThan(0);
  });

  it("copies left to right between hosts as a job", async () => {
    saveSides("host:1", "host:2");
    state.panes[1] = { selected: [file("/home/h1/a.bin")] };
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    const refresh = vi.fn();
    window.addEventListener("file-manager:refresh", refresh);

    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    expect(sendButton("right", false).disabled).toBe(true);
    fireEvent.click(sendButton("left", false));

    await waitFor(() =>
      expect(api.copyBetween).toHaveBeenCalledWith({
        sourceSessionId: "s1",
        paths: ["/home/h1/a.bin"],
        destSessionId: "s2",
        destPath: "/home/h2/a.bin",
        move: false,
      }),
    );
    await waitFor(() =>
      expect(api.addTransferRecent).toHaveBeenCalledWith(
        1,
        2,
        "/home/h2",
        "/home/h2",
      ),
    );
    expect(refresh).toHaveBeenCalled();
    window.removeEventListener("file-manager:refresh", refresh);
  });

  it("moves right to left", async () => {
    saveSides("host:1", "host:2");
    state.panes[2] = { selected: [file("/home/h2/b.bin")] };
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await waitFor(() => expect(sendButton("right", true).disabled).toBe(false));
    fireEvent.click(sendButton("right", true));
    await waitFor(() =>
      expect(api.copyBetween).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceSessionId: "s2",
          destSessionId: "s1",
          destPath: "/home/h1/b.bin",
          move: true,
        }),
      ),
    );
  });

  it("asks about a clash once and applies the answer to all", async () => {
    saveSides("host:1", "host:2");
    state.panes[1] = {
      selected: [file("/home/h1/a.bin"), file("/home/h1/b.bin")],
    };
    api.listFiles.mockResolvedValue([
      { name: "a.bin", type: "file" },
      { name: "b.bin", type: "file" },
    ]);
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    fireEvent.click(sendButton("left", false));

    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByLabelText("fileManager.conflictApplyToAll"),
    );
    fireEvent.click(within(dialog).getByText("fileManager.conflict-keep-both"));

    await waitFor(() => expect(api.copyBetween).toHaveBeenCalledTimes(2));
    expect(api.copyBetween.mock.calls.map(([call]) => call.destPath)).toEqual([
      "/home/h2/a (1).bin",
      "/home/h2/b (1).bin",
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("copies nothing when the clash question is cancelled", async () => {
    saveSides("host:1", "host:2");
    state.panes[1] = { selected: [file("/home/h1/a.bin")] };
    api.listFiles.mockResolvedValue([{ name: "a.bin", type: "file" }]);
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    fireEvent.click(sendButton("left", false));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByText("common.cancel"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.copyBetween).not.toHaveBeenCalled();
  });

  it("copies into a folder dropped on from the other side", async () => {
    saveSides("host:1", "host:2");
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await waitFor(() => expect(state.views[2].link).toBeTruthy());
    await act(async () => {
      state.views[2].link!.onDropFromPane("s1", [file("/home/h1/a.bin")], {
        name: "in",
        path: "/home/h2/in",
        type: "directory",
      });
    });
    await waitFor(() =>
      expect(api.copyBetween).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceSessionId: "s1",
          destPath: "/home/h2/in/a.bin",
          move: false,
        }),
      ),
    );
    expect(api.addTransferRecent).not.toHaveBeenCalled();
  });

  it("copies on one host with a single host call, keeping both in the same folder", async () => {
    saveSides("host:1", "host:1");
    state.panes[1] = { selected: [file("/home/h1/a.bin")] };
    render(<SftpTransferTab />);
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    fireEvent.click(sendButton("left", false));
    await waitFor(() =>
      expect(api.copyOnHost).toHaveBeenCalledWith("s1", "copy", "/home/h1", [
        { source: "/home/h1/a.bin", name: "a (1).bin", overwrite: false },
      ]),
    );
    expect(api.copyBetween).not.toHaveBeenCalled();
  });

  it("says when a copy on one host fails", async () => {
    saveSides("host:1", "host:1");
    state.panes[1] = { selected: [file("/home/h1/a.bin")] };
    api.copyOnHost.mockResolvedValue([false]);
    render(<SftpTransferTab />);
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    fireEvent.click(sendButton("left", false));
    await waitFor(() =>
      expect(api.toastError).toHaveBeenCalledWith("sftpTransfer.actionFailed"),
    );
  });

  it("uploads from this computer and offers no move", async () => {
    state.electron = true;
    saveSides("local", "host:2");
    const uploadLocal = vi.fn();
    state.panes[2] = { uploadLocal };
    render(<SftpTransferTab />);
    await screen.findByTestId("local-pane");
    await screen.findByTestId("files-2");
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    expect(sendButton("left", true).disabled).toBe(true);
    fireEvent.click(sendButton("left", false));
    expect(uploadLocal).toHaveBeenCalledWith(["/local/dir/up.txt"], undefined);
  });

  it("downloads to this computer", async () => {
    state.electron = true;
    saveSides("host:1", "local");
    const downloadToLocal = vi.fn();
    state.panes[1] = { selected: [file("/home/h1/a.bin")], downloadToLocal };
    render(<SftpTransferTab />);
    await screen.findByTestId("local-pane");
    await waitFor(() => expect(sendButton("left", false).disabled).toBe(false));
    fireEvent.click(sendButton("left", false));
    expect(downloadToLocal).toHaveBeenCalledWith(
      ["/home/h1/a.bin"],
      "/local/dir",
    );
  });

  it("offers folder sync next to an SSH host only", async () => {
    state.electron = true;
    saveSides("local", "host:2");
    const { unmount } = render(<SftpTransferTab />);
    const open = await screen.findByRole("button", {
      name: "sftpTransfer.sync.open",
    });
    fireEvent.click(open);
    expect(await screen.findByText("/local/dir > /home/h2")).toBeTruthy();
    unmount();

    saveSides("host:1", "host:2");
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    expect(
      screen.queryByRole("button", { name: "sftpTransfer.sync.open" }),
    ).toBeNull();
  });

  it.each([
    ["connect", 0],
    ["view", 1],
  ])("offers folder sync by share level (%s)", async (level, buttons) => {
    state.electron = true;
    state.hosts = [
      { ...host(2, "beta"), isShared: true, permissionLevel: level },
    ];
    saveSides("local", "host:2");
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await screen.findByTestId("local-pane");
    expect(
      screen.queryAllByRole("button", { name: "sftpTransfer.sync.open" }),
    ).toHaveLength(buttons);
  });

  it("waits with folder sync until the host's folder is known", async () => {
    state.electron = true;
    state.panes[2] = { path: "." };
    saveSides("local", "host:2");
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await screen.findByTestId("local-pane");
    expect(
      screen.queryByRole("button", { name: "sftpTransfer.sync.open" }),
    ).toBeNull();
  });

  it("shows one side at a time on a phone", async () => {
    state.mobile = true;
    saveSides("host:1", "host:2");
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    expect(side("left").className).toContain("flex");
    expect(side("right").className).toContain("hidden");
    fireEvent.click(screen.getByRole("radio", { name: "beta" }));
    expect(side("left").className).toContain("hidden");
    expect(side("right").className).not.toContain("hidden");
  });

  it("gives each Files view a menu entry for the other side", async () => {
    saveSides("host:1", "host:2");
    state.panes[1] = { selected: [file("/home/h1/a.bin")] };
    render(<SftpTransferTab />);
    await screen.findByTestId("files-2");
    await waitFor(() => expect(state.views[1].link?.peerName).toBe("beta"));
    await act(async () => {
      state.views[1].link!.onSend!([file("/home/h1/c.bin")], false);
    });
    await waitFor(() =>
      expect(api.copyBetween).toHaveBeenCalledWith(
        expect.objectContaining({ paths: ["/home/h1/c.bin"] }),
      ),
    );
  });
});
