import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useFilesOpenFiles } from "@/features/file-manager/useFilesOpenFiles";

const api = vi.hoisted(() => ({ identifySSHSymlink: vi.fn() }));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => api);
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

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
});
