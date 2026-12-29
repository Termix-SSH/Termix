import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useFilesOpenFiles } from "@/features/file-manager/useFilesOpenFiles";

const api = vi.hoisted(() => ({
  identifySSHSymlink: vi.fn(),
  downloadSSHFile: vi.fn(),
  writeSSHFile: vi.fn(),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/file-manager/api/client", () => ({
  fileManagerApi: () => ({
    post: async () => ({ data: { success: true, editId: "e1" } }),
  }),
}));
vi.mock("@/features/file-manager/lib/local-files", () => ({
  canOpenInExternalEditor: () => true,
}));
const events = vi.hoisted(() => ({
  send: (_event: object) => {},
}));
vi.mock("@/features/file-manager/lib/local-events", () => ({
  subscribeLocalEvents: (listener: (event: object) => void) => {
    events.send = listener;
    return () => {};
  },
}));

describe("useFilesOpenFiles", () => {
  it("says a broken link leads nowhere without asking the host", async () => {
    const state = {
      sshSessionId: "1",
      currentHost: { id: 1 },
      t: (key: string, values?: { target?: string }) =>
        `${key} ${values?.target ?? ""}`,
    };
    const { result } = renderHook(() =>
      useFilesOpenFiles(
        state as unknown as Parameters<typeof useFilesOpenFiles>[0],
        {} as Parameters<typeof useFilesOpenFiles>[1],
        {} as Parameters<typeof useFilesOpenFiles>[2],
        {} as Parameters<typeof useFilesOpenFiles>[3],
        vi.fn(),
      ),
    );

    await act(() =>
      result.current.handleFileOpen({
        name: "old",
        path: "/srv/old",
        type: "link",
        linkTarget: "/gone",
        linkBroken: true,
      }),
    );

    expect(toast.error).toHaveBeenCalledWith(
      "fileManager.links.brokenLink /gone",
    );
    expect(api.identifySSHSymlink).not.toHaveBeenCalled();
  });

  it("asks before an outside editor replaces a change made on the host", async () => {
    const onHost = (text: string) =>
      api.downloadSSHFile.mockResolvedValue({ content: btoa(text) });
    const confirm = vi.fn().mockResolvedValue(false);
    const state = {
      sshSessionId: "1",
      t: (key: string) => key,
      confirm,
    };
    const { result } = renderHook(() =>
      useFilesOpenFiles(
        state as unknown as Parameters<typeof useFilesOpenFiles>[0],
        {} as Parameters<typeof useFilesOpenFiles>[1],
        {} as Parameters<typeof useFilesOpenFiles>[2],
        { ensureSSHConnection: async () => {} } as unknown as Parameters<
          typeof useFilesOpenFiles
        >[3],
        vi.fn(),
      ),
    );
    onHost("one");
    await act(() =>
      result.current.handleOpenExternally({
        name: "a.txt",
        path: "/a.txt",
        type: "file",
      }),
    );
    const save = async (content: string) => {
      await act(async () => {
        events.send({ type: "editor-saved", editId: "e1", content });
      });
    };

    await save("two");
    expect(api.writeSSHFile).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();

    onHost("theirs");
    await save("three");
    expect(confirm).toHaveBeenCalled();
    expect(api.writeSSHFile).toHaveBeenCalledTimes(1);

    confirm.mockResolvedValue(true);
    await save("three");
    expect(api.writeSSHFile).toHaveBeenLastCalledWith("1", "/a.txt", "three");
  });
});
