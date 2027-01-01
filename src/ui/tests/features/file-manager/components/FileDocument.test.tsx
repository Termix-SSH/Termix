import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { FileDocument } from "@/features/file-manager/components/FileDocument";
import type { FileItem, SSHHost } from "@/features/file-manager/host-types";

const api = vi.hoisted(() => ({
  downloadSSHFileStream: vi.fn(),
  readSSHFile: vi.fn(),
  getSSHStatus: vi.fn(async () => ({ connected: true })),
  connectSSH: vi.fn(),
  writeSSHFile: vi.fn(),
  setSudoPassword: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
vi.mock("sonner", () => ({
  toast: {
    loading: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, values?: { error?: string }) =>
      values?.error ? `${key} ${values.error}` : key,
  }),
}));
const editor = vi.hoisted(() => ({
  saved: null as null | ((event: Record<string, unknown>) => void),
}));
vi.mock("@/features/file-manager/lib/local-events", () => ({
  subscribeLocalEvents: (handler: (event: Record<string, unknown>) => void) => {
    editor.saved = handler;
    return () => {};
  },
}));
vi.mock("@/features/file-manager/api/client", () => ({
  fileManagerApi: () => ({
    post: async () => ({ data: { success: true, editId: "e1" } }),
  }),
}));
const sudo = vi.hoisted(() => ({
  props: null as null | {
    open: boolean;
    onSubmit: (password: string) => void;
  },
}));
vi.mock("@/features/file-manager/SudoPasswordDialog", () => ({
  SudoPasswordDialog: (props: NonNullable<typeof sudo.props>) => {
    sudo.props = props;
    return null;
  },
}));

interface ViewerProps {
  file: FileItem;
  content: string;
  savedContent: string;
  onSave: (content: string) => Promise<void>;
  onContentChange: (value: string) => void;
  onRevert: () => Promise<void>;
  onOpenExternal: () => Promise<void>;
  resetKey: number;
  loadError?: string;
}
let viewer: ViewerProps | null = null;
vi.mock("@/features/file-manager/components/FileViewer", () => ({
  FileViewer: (props: ViewerProps) => {
    viewer = props;
    return null;
  },
}));

const file: FileItem = { name: "notes.txt", path: "/notes.txt", type: "file" };
const host = { id: 1, name: "host", ip: "127.0.0.1", port: 22 } as SSHHost;

beforeEach(() => {
  vi.clearAllMocks();
  viewer = null;
  api.readSSHFile.mockResolvedValue({ content: "hello", encoding: "utf8" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function open() {
  render(
    <FileDocument
      onClose={() => {}}
      file={{ ...file }}
      sshSessionId="s"
      sshHost={host}
    />,
  );
  await waitFor(() => expect(viewer?.savedContent).toBe("hello"));
}

describe("FileDocument", () => {
  it("ignores a missing file response after leaving the editor", async () => {
    let rejectRead!: (error: Error) => void;
    const pending = new Promise<never>((_, reject) => {
      rejectRead = reject;
    });
    api.readSSHFile.mockReturnValueOnce(pending);
    const close = vi.fn();
    const missing = vi.fn();
    const { unmount } = render(
      <FileDocument
        file={file}
        sshSessionId="s"
        sshHost={host}
        onClose={close}
        onFileNotFound={missing}
      />,
    );
    await waitFor(() => expect(api.readSSHFile).toHaveBeenCalled());
    unmount();
    await act(async () => rejectRead(new Error("File not found")));
    expect(close).not.toHaveBeenCalled();
    expect(missing).not.toHaveBeenCalled();
  });

  it.each(["drawing.svg", "page.pdf"])(
    "gives %s to its preview as base64 when it arrives as text",
    async (name) => {
      api.readSSHFile.mockResolvedValue({
        content: "<svg>é</svg>",
        encoding: "utf8",
      });
      render(
        <FileDocument
          onClose={() => {}}
          file={{ name, path: `/${name}`, type: "file" }}
          sshSessionId="s"
          sshHost={host}
        />,
      );
      await waitFor(() =>
        expect(viewer?.content).toBe(
          Buffer.from("<svg>é</svg>").toString("base64"),
        ),
      );
    },
  );

  it.each([
    [new Error("disk full"), "fileManager.failedToLoadFile disk full"],
    [new Error("connection lost"), "fileManager.sshConnectionFailed"],
    [{ response: { status: 404 } }, "fileManager.fileNotFoundAndRemoved"],
    [
      { response: { data: { tooLarge: true, error: "9 GB" } } },
      "fileManager.fileTooLarge 9 GB",
    ],
  ])("says why a file did not open, %o", async (error, message) => {
    api.readSSHFile.mockRejectedValueOnce(error);
    render(
      <FileDocument
        file={{ ...file }}
        sshSessionId="s"
        sshHost={host}
        onClose={() => {}}
        onFileNotFound={() => {}}
      />,
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(message);
  });

  it("says why reloading a file failed", async () => {
    await open();
    api.readSSHFile.mockRejectedValueOnce(new Error("disk full"));
    await act(() => viewer!.onRevert());
    expect(toast.error).toHaveBeenCalledWith(
      "fileManager.failedToLoadFile disk full",
    );
  });

  it("treats an emptied file as a change", async () => {
    await open();
    act(() => viewer!.onContentChange(""));
    expect(viewer!.content).toBe("");
    expect(viewer!.savedContent).toBe("hello");
  });

  it("shows base64 text files as text", async () => {
    api.readSSHFile.mockResolvedValue({
      content: btoa("hello"),
      encoding: "base64",
    });
    await open();
    expect(viewer!.content).toBe("hello");
  });

  it("saves a Windows file with its own line ends", async () => {
    api.readSSHFile.mockResolvedValue({
      content: "a\r\nb\r\n",
      encoding: "utf8",
    });
    render(
      <FileDocument
        onClose={() => {}}
        file={{ ...file }}
        sshSessionId="s"
        sshHost={host}
      />,
    );
    await waitFor(() => expect(viewer?.savedContent).toBe("a\r\nb\r\n"));
    vi.useFakeTimers();
    act(() => viewer!.onContentChange("a\nc\n"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.writeSSHFile.mock.calls[0][2]).toBe("a\r\nc\r\n");
  });

  it("shows the new size after a save, not the old size and date", async () => {
    render(
      <FileDocument
        onClose={() => {}}
        file={{ ...file, size: 5, modified: "Jan 1 14:32" }}
        sshSessionId="s"
        sshHost={host}
      />,
    );
    await waitFor(() => expect(viewer?.savedContent).toBe("hello"));
    expect(viewer?.file).toMatchObject({ size: 5, modified: "Jan 1 14:32" });
    await act(async () => viewer!.onSave("hello there"));
    expect(viewer?.file.size).toBe(11);
    expect(viewer?.file.modified).toBeUndefined();
  });

  it("asks before saving over a change made on the host", async () => {
    await open();
    api.readSSHFile.mockResolvedValue({
      content: "theirs",
      encoding: "utf8",
      version: "v2",
    });
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await act(() => viewer!.onSave("mine"));
    expect(api.writeSSHFile).not.toHaveBeenCalled();

    ask.mockReturnValue(true);
    await act(() => viewer!.onSave("mine"));
    expect(api.writeSSHFile.mock.calls[0][2]).toBe("mine");
    expect(api.writeSSHFile.mock.calls[0][6]).toBe("v2");
  });

  it("asks again when the file changes while it is being saved", async () => {
    api.readSSHFile.mockResolvedValue({
      content: "hello",
      encoding: "utf8",
      version: "v1",
    });
    await open();
    api.writeSSHFile.mockRejectedValueOnce(
      Object.assign(new Error("Conflict"), { status: 409 }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await act(() => viewer!.onSave("mine"));
    expect(api.writeSSHFile.mock.calls.map((call) => call[6])).toEqual([
      "v1",
      undefined,
    ]);
  });

  it("does not report an auto save that failed", async () => {
    await open();
    vi.useFakeTimers();
    api.writeSSHFile.mockRejectedValueOnce(new Error("disk full"));
    act(() => viewer!.onContentChange("changed"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe("FileDocument in a desktop frame", () => {
  afterEach(() => {
    delete (window as { IS_ELECTRON?: boolean }).IS_ELECTRON;
  });

  it("shows what the external editor saved in the built-in editor", async () => {
    (window as { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
    await open();
    const before = viewer!.resetKey;
    await act(() => viewer!.onOpenExternal());
    await act(async () =>
      editor.saved!({ type: "editor-saved", editId: "e1", content: "new" }),
    );
    await waitFor(() => expect(viewer!.savedContent).toBe("new"));
    // The viewer keeps its own copy of the text until this moves.
    expect(viewer!.resetKey).toBeGreaterThan(before);
  });

  it("offers the external editor without window.electronAPI", async () => {
    (window as { IS_ELECTRON?: boolean }).IS_ELECTRON = true;
    expect(window.electronAPI).toBeUndefined();
    await open();
    const props = viewer as unknown as Record<string, unknown>;
    expect(typeof props.onOpenExternal).toBe("function");
    // Picking an editor needs the app's dialog, which a frame lacks.
    expect(props.onChooseExternalEditor).toBeUndefined();
  });

  it("says when the app would not save the picked editor", async () => {
    const setSetting = vi.fn(async () => ({
      success: false,
      error: "not picked",
    }));
    vi.stubGlobal("electronAPI", {
      showOpenDialog: async () => ({
        canceled: false,
        filePaths: ["/usr/bin/editor"],
      }),
      setSetting,
    });
    await open();
    const props = viewer as unknown as Record<string, () => Promise<void>>;
    await act(() => props.onChooseExternalEditor());
    expect(setSetting).toHaveBeenCalledWith(
      "fileManager.externalEditorPath",
      "/usr/bin/editor",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining("not picked"),
    );
    vi.unstubAllGlobals();
  });

  it("hides it in a browser", async () => {
    await open();
    const props = viewer as unknown as Record<string, unknown>;
    expect(props.onOpenExternal).toBeUndefined();
  });
});

describe("a file the user may not read", () => {
  it("asks for the sudo password and reads it again", async () => {
    api.readSSHFile.mockRejectedValueOnce({
      response: { data: { needsSudo: true, error: "Permission denied" } },
    });
    render(
      <FileDocument
        onClose={() => {}}
        file={{ ...file }}
        sshSessionId="s"
        sshHost={host}
      />,
    );
    await waitFor(() => expect(sudo.props?.open).toBe(true));
    expect(viewer?.loadError).toBe("fileManager.permissionDenied");

    await act(async () => sudo.props!.onSubmit("secret"));

    expect(api.setSudoPassword).toHaveBeenCalledWith("s", "secret");
    await waitFor(() => expect(viewer?.savedContent).toBe("hello"));
    expect(viewer?.loadError).toBeUndefined();
  });

  it("shows why instead of an empty file", async () => {
    api.readSSHFile.mockRejectedValue({
      response: { data: { error: "Path is not a regular file" } },
    });
    render(
      <FileDocument
        onClose={() => {}}
        file={{ ...file }}
        sshSessionId="s"
        sshHost={host}
      />,
    );

    await waitFor(() =>
      expect(viewer?.loadError).toContain("Path is not a regular file"),
    );
  });
});
