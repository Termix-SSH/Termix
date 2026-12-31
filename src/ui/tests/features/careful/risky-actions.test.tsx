// Each action asks once on a host marked "Be careful", and no more than
// before on any other.
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  confirm: vi.fn(async (_options: { title: string; warning?: string }) => true),
  t: (key: string) => key,
  docker: {
    containerAction: vi.fn(async () => {}),
    removeContainer: vi.fn(async () => {}),
    checkUpdates: vi.fn(async () => ({ images: {} })),
    updateContainer: vi.fn(async () => ({ recreated: true })),
  },
  trashItems: vi.fn(async (_session: string, paths: string[]) =>
    paths.map((path) => ({ path, success: true })),
  ),
  startRun: vi.fn(async () => ({ runId: "r" })),
  execute: vi.fn(async () => ({ success: true })),
  api: {},
  invoke: vi.fn(
    async (_id: string, ..._args: unknown[]): Promise<unknown> => true,
  ),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: m.t }),
  usePluginApi: () => m.api,
  usePermission: () => true,
  invokeAction: m.invoke,
}));
vi.mock("@/components/surface/surface-hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfirm: () => m.confirm,
}));
vi.mock("@/features/docker/docker-api", () => ({
  useDockerApi: () => m.docker,
}));
vi.mock("@/features/snippets/snippets-api", () => ({
  createSnippetsApi: () => ({
    startRun: m.startRun,
    execute: m.execute,
    get: async () => null,
  }),
}));
vi.mock("@/features/file-manager/api/ssh-file-operations-api", () => ({
  trashSSHItems: m.trashItems,
  cancelDeleteItems: vi.fn(),
  setSudoPassword: vi.fn(),
}));

import { setCarefulHosts } from "@/lib/careful-hosts";
import { CarefulHostContext } from "@/components/surface/careful-confirm";
import { useContainerActions } from "@/features/docker/containers/use-container-actions";
import { useUpdateChecker } from "@/features/docker/use-updates";
import type { DockerContainer } from "@/features/docker/types";
import { useFilesDelete } from "@/features/file-manager/useFilesDelete";
import { withCareful } from "@/components/surface/careful-confirm";
import { askPower } from "@/features/proxmox/ask-power";
import { QuickActionButtons } from "@/features/snippets/QuickActionButtons";
import { runInSession } from "@/features/snippets/run-flows";
import { useSnippetRunner } from "@/features/snippets/use-snippet-runner";
import type { Snippet } from "@/features/snippets/types";
import {
  askBroadcastMembers,
  toggleBroadcast,
} from "@/features/ssh-terminal/terminal-tools/broadcast/ask-broadcast";
import {
  getBroadcastState,
  resetBroadcastStore,
} from "@/features/ssh-terminal/terminal-tools/broadcast/broadcast-store";
import { registerSession } from "@/features/ssh-terminal/session-registry";

const MARKED = 1;
const NORMAL = 2;
const warned = () =>
  m.confirm.mock.calls.filter(([options]) => options.warning).length;
const asked = () => m.confirm.mock.calls.length;

beforeEach(() => {
  vi.clearAllMocks();
  m.confirm.mockResolvedValue(true);
  setCarefulHosts([
    { id: MARKED, name: "prod", careful: true },
    { id: NORMAL, name: "test" },
  ]);
});
afterEach(() => {
  cleanup();
  setCarefulHosts([]);
  resetBroadcastStore();
});

describe("containers", () => {
  const web = {
    id: "c",
    name: "/web",
    state: "running",
    image: "nginx",
  } as DockerContainer;
  type Action = "start" | "stop" | "restart" | "remove";
  function run(hostId: number, action: Action) {
    const { result } = renderHook(() => useContainerActions("s", () => {}), {
      wrapper: ({ children }) => (
        <CarefulHostContext.Provider value={hostId}>
          {children}
        </CarefulHostContext.Provider>
      ),
    });
    return act(() => result.current.run(web, action));
  }

  it.each(["stop", "restart"] as const)("%s", async (action) => {
    await run(NORMAL, action);
    expect(asked()).toBe(0);
    await run(MARKED, action);
    expect([asked(), warned()]).toEqual([1, 1]);
    expect(m.docker.containerAction).toHaveBeenCalledTimes(2);
    m.confirm.mockResolvedValue(false);
    await run(MARKED, action);
    expect(m.docker.containerAction).toHaveBeenCalledTimes(2);
  });

  it("remove asks once either way", async () => {
    await run(NORMAL, "remove");
    expect([asked(), warned()]).toEqual([1, 0]);
    await run(MARKED, "remove");
    expect([asked(), warned()]).toEqual([2, 1]);
  });

  it("start does not ask", async () => {
    await run(MARKED, "start");
    expect(asked()).toBe(0);
  });

  it("an update asks once either way", async () => {
    for (const [hostId, lines] of [
      [NORMAL, 0],
      [MARKED, 1],
    ]) {
      m.confirm.mockClear();
      const { result } = renderHook(() =>
        useUpdateChecker("s", false, () => {}, hostId),
      );
      await act(async () => result.current.value.update(web));
      expect([asked(), warned()]).toEqual([1, lines]);
    }
  });
});

describe("files", () => {
  function remove(hostId: number, type: string, permanent: boolean) {
    const state = {
      t: m.t,
      currentPath: "/",
      sshSessionId: "s",
      updateDeletingPaths: vi.fn(),
      deletingPathsRef: { current: new Set() },
      clearSelection: vi.fn(),
      commitFilesForPath: vi.fn(),
      filesForPath: () => [],
      pendingDeleteRef: { current: Promise.resolve() },
      currentHost: { id: hostId },
      confirm: (options: { title: string }) =>
        m.confirm(withCareful([hostId], options)),
      blockedByLock: () => false,
      confirmBeforeTrash: false,
    };
    const { result } = renderHook(() =>
      useFilesDelete(
        state as never,
        { ensureSSHConnection: vi.fn() } as never,
        { handleRefreshDirectory: vi.fn(), loadDirectory: vi.fn() } as never,
        { handleDownloadFile: vi.fn() } as never,
      ),
    );
    return act(() =>
      result.current.handleDeleteFiles(
        [{ name: "a", path: "/a", type } as never],
        { permanent },
      ),
    );
  }

  it("moving a file to the trash does not ask", async () => {
    await remove(MARKED, "file", false);
    expect(asked()).toBe(0);
    expect(m.trashItems).toHaveBeenCalledTimes(1);
  });

  it("deleting for good asks once either way", async () => {
    await remove(NORMAL, "file", true);
    expect([asked(), warned()]).toEqual([1, 0]);
    await remove(MARKED, "file", true);
    expect([asked(), warned()]).toEqual([2, 1]);
  });

  it("deleting a folder asks on a marked host", async () => {
    await remove(NORMAL, "directory", false);
    expect(asked()).toBe(0);
    await remove(MARKED, "directory", false);
    expect([asked(), warned()]).toEqual([1, 1]);
  });
});

describe("snippets", () => {
  const snippet = { id: 5, name: "clean", content: "ls" } as Snippet;

  it("on many hosts asks one question", async () => {
    const { result } = renderHook(() => useSnippetRunner(false));
    act(() => result.current.runOnHosts(snippet, [{ id: NORMAL }]));
    expect(asked()).toBe(0);
    await act(async () =>
      result.current.runOnHosts(snippet, [{ id: MARKED }, { id: NORMAL }]),
    );
    expect([asked(), warned()]).toEqual([1, 1]);
    expect(m.startRun).toHaveBeenCalledTimes(2);
  });

  it("asks once when every run already asks", async () => {
    const { result } = renderHook(() => useSnippetRunner(true));
    await act(async () => result.current.runOnHosts(snippet, [{ id: MARKED }]));
    expect([asked(), warned()]).toEqual([1, 1]);
  });

  it("in terminals asks for a run, not for pasting a note", async () => {
    const { result } = renderHook(() => useSnippetRunner(false));
    const targets = [
      { sessionId: "a", host: { id: MARKED } },
      { sessionId: "b", host: { id: NORMAL } },
    ];
    await act(async () => result.current.runSnippet(snippet, targets));
    expect([asked(), warned()]).toEqual([1, 1]);
    await act(async () =>
      result.current.runSnippet({ ...snippet, isNote: true }, targets),
    );
    expect(asked()).toBe(1);
  });

  it("in the active terminal finds out whose it is", async () => {
    m.invoke.mockImplementation(async (id) =>
      id === "terminal.activeHostId" ? MARKED : true,
    );
    const { result } = renderHook(() => useSnippetRunner(false));
    await act(async () => result.current.runOnActive(snippet, null));
    await waitFor(() => expect([asked(), warned()]).toEqual([1, 1]));
    m.invoke.mockImplementation(async () => true);
  });

  it("from a key or the command palette", async () => {
    const app = { t: m.t, api: {}, confirm: m.confirm } as never;
    await runInSession(app, snippet, { sessionId: "a" }, { id: NORMAL });
    expect(asked()).toBe(0);
    await runInSession(app, snippet, { sessionId: "a" }, { id: MARKED });
    expect([asked(), warned()]).toEqual([1, 1]);
  });

  it("a quick action", async () => {
    const show = (id: number) =>
      render(
        <QuickActionButtons
          host={{
            id,
            pluginSettings: {
              snippets: { quickActions: [{ name: "Clean", snippetId: 5 }] },
            },
          }}
        />,
      );
    show(NORMAL);
    fireEvent.click(screen.getByRole("button", { name: "Clean" }));
    await waitFor(() => expect(m.execute).toHaveBeenCalledTimes(1));
    expect(asked()).toBe(0);
    cleanup();
    show(MARKED);
    fireEvent.click(screen.getByRole("button", { name: "Clean" }));
    await waitFor(() => expect(m.execute).toHaveBeenCalledTimes(2));
    expect([asked(), warned()]).toEqual([1, 1]);
  });
});

describe("a Proxmox guest", () => {
  it.each(["shutdown", "reboot"] as const)("%s", async (action) => {
    const ask = (hostId: number | null) =>
      askPower(m.confirm, m.t, { name: "vm", hostId }, action);
    await ask(null);
    await ask(NORMAL);
    expect(asked()).toBe(0);
    await ask(MARKED);
    expect([asked(), warned()]).toEqual([1, 1]);
  });

  it("stop asks once either way, start never", async () => {
    const guest = { name: "vm", hostId: MARKED };
    await askPower(m.confirm, m.t, { name: "vm", hostId: null }, "stop");
    expect([asked(), warned()]).toEqual([1, 0]);
    await askPower(m.confirm, m.t, guest, "stop");
    expect([asked(), warned()]).toEqual([2, 1]);
    await askPower(m.confirm, m.t, guest, "start");
    expect(asked()).toBe(2);
  });
});

describe("typing to many terminals", () => {
  const closers: (() => void)[] = [];
  beforeEach(() => {
    for (const [id, hostId] of [
      ["prod", MARKED],
      ["a", NORMAL],
      ["b", NORMAL],
    ] as const)
      closers.push(registerSession({ id, hostId }, {} as never));
  });
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });
  const members = () => getBroadcastState().members;

  it("does not ask for normal hosts", async () => {
    await askBroadcastMembers(m.confirm, ["a", "b"]);
    expect(asked()).toBe(0);
    expect(members()).toEqual(["a", "b"]);
  });

  it("asks when a marked host is added, and leaves it out on no", async () => {
    await askBroadcastMembers(m.confirm, ["a", "b"]);
    m.confirm.mockResolvedValue(false);
    await askBroadcastMembers(m.confirm, ["a", "b", "prod"]);
    expect([asked(), warned()]).toEqual([1, 1]);
    expect(members()).toEqual(["a", "b"]);
  });

  it("asks when the group starts, not on one terminal or later ones", async () => {
    toggleBroadcast(m.confirm, "prod");
    await waitFor(() => expect(members()).toEqual(["prod"]));
    expect(asked()).toBe(0);
    toggleBroadcast(m.confirm, "a");
    await waitFor(() => expect(members()).toEqual(["prod", "a"]));
    expect([asked(), warned()]).toEqual([1, 1]);
    toggleBroadcast(m.confirm, "b");
    await waitFor(() => expect(members()).toHaveLength(3));
    expect(asked()).toBe(1);
    toggleBroadcast(m.confirm, "b");
    expect(members()).toEqual([]);
  });
});
