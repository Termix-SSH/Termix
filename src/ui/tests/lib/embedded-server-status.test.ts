import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getEmbeddedServerFailure,
  PLUGINS_LISTED_WAIT_MS,
  waitForEmbeddedPlugins,
} from "@/lib/embedded-server-status";

function setElectronAPI(api: unknown) {
  (window as unknown as { electronAPI?: unknown }).electronAPI = api;
}

afterEach(() => {
  delete (window as unknown as { electronAPI?: unknown }).electronAPI;
});

describe("getEmbeddedServerFailure", () => {
  it("returns null outside Electron, where there is no embedded backend", async () => {
    await expect(getEmbeddedServerFailure()).resolves.toBeNull();
  });

  it("returns null while the backend is merely still booting", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi
        .fn()
        .mockResolvedValue({ running: false, failure: null }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toBeNull();
  });

  it("surfaces a port conflict with the port that was taken", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockResolvedValue({
        running: false,
        failure: { reason: "port-in-use", port: 30001 },
      }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toEqual({
      reason: "port-in-use",
      port: 30001,
      lines: [],
    });
  });

  it("surfaces a database too old to open", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockResolvedValue({
        running: false,
        failure: { reason: "old-database", port: null },
      }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toEqual({
      reason: "old-database",
      port: null,
      lines: [],
    });
  });

  it("surfaces a generic crash", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockResolvedValue({
        running: false,
        failure: { reason: "crashed", port: null },
      }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toEqual({
      reason: "crashed",
      port: null,
      lines: [],
    });
  });

  it("passes on the last lines and drops anything that is not text", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockResolvedValue({
        running: false,
        failure: {
          reason: "native-module",
          port: null,
          lines: ["NODE_MODULE_VERSION 148", 5, null],
        },
      }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toEqual({
      reason: "native-module",
      port: null,
      lines: ["NODE_MODULE_VERSION 148"],
    });
  });

  it("returns null when an older desktop build does not expose the status channel", async () => {
    setElectronAPI({ isElectron: true });
    await expect(getEmbeddedServerFailure()).resolves.toBeNull();
  });

  it("returns null rather than throwing when the IPC call itself fails", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockRejectedValue(new Error("no ipc")),
    });
    await expect(getEmbeddedServerFailure()).resolves.toBeNull();
  });

  it("ignores a failure payload with an unrecognized reason", async () => {
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn().mockResolvedValue({
        running: false,
        failure: { reason: "something-new", port: 30001 },
      }),
    });
    await expect(getEmbeddedServerFailure()).resolves.toEqual({
      reason: "crashed",
      port: null,
      lines: [],
    });
  });
});

describe("waitForEmbeddedPlugins", () => {
  afterEach(() => vi.useRealTimers());

  function serverReports(...statuses: Array<Record<string, unknown>>) {
    const getEmbeddedServerStatus = vi.fn();
    for (const status of statuses) {
      getEmbeddedServerStatus.mockResolvedValueOnce(status);
    }
    getEmbeddedServerStatus.mockResolvedValue(statuses[statuses.length - 1]);
    setElectronAPI({ isElectron: true, getEmbeddedServerStatus });
    return getEmbeddedServerStatus;
  }

  async function watch(promise: Promise<string>) {
    const done = vi.fn();
    void promise.then(done);
    await vi.advanceTimersByTimeAsync(0);
    return done;
  }

  it("does not wait outside Electron", async () => {
    await expect(waitForEmbeddedPlugins()).resolves.toBe("listed");
  });

  it("waits while the local server is still finding its plugins", async () => {
    vi.useFakeTimers();
    const status = serverReports(
      { pluginsListed: false, failure: null },
      { pluginsListed: false, failure: null },
      { pluginsListed: true, failure: null },
    );
    const done = await watch(waitForEmbeddedPlugins());
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toHaveBeenCalledExactlyOnceWith("listed");
    expect(status).toHaveBeenCalledTimes(3);
  });

  it("reports a local server that failed", async () => {
    vi.useFakeTimers();
    serverReports({
      pluginsListed: false,
      failure: { reason: "crashed", port: null },
    });
    expect(await watch(waitForEmbeddedPlugins())).toHaveBeenCalledWith(
      "failed",
    );
  });

  it("reports plugins still pending once a stalled start passes the limit", async () => {
    vi.useFakeTimers();
    serverReports({ pluginsListed: false, failure: null });
    const done = await watch(waitForEmbeddedPlugins());
    await vi.advanceTimersByTimeAsync(PLUGINS_LISTED_WAIT_MS - 1000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toHaveBeenCalledExactlyOnceWith("pending");
  });

  it("stops at the limit when a status call never answers", async () => {
    vi.useFakeTimers();
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn(() => new Promise(() => {})),
    });
    const done = await watch(waitForEmbeddedPlugins());
    await vi.advanceTimersByTimeAsync(PLUGINS_LISTED_WAIT_MS - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledExactlyOnceWith("pending");
  });

  it("stops at the limit when a status call answers after it", async () => {
    vi.useFakeTimers();
    let answer!: (status: unknown) => void;
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn(
        () => new Promise((resolve) => (answer = resolve)),
      ),
    });
    const done = await watch(waitForEmbeddedPlugins());
    await vi.advanceTimersByTimeAsync(PLUGINS_LISTED_WAIT_MS);
    expect(done).toHaveBeenCalledExactlyOnceWith("pending");
    answer({ pluginsListed: true, failure: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
  });

  it("keeps checking after a failed call once the plugins were reported pending", async () => {
    vi.useFakeTimers();
    const status = vi
      .fn()
      .mockResolvedValueOnce({ pluginsListed: false, failure: null })
      .mockRejectedValueOnce(new Error("main process busy"))
      .mockResolvedValue({ pluginsListed: true, failure: null });
    setElectronAPI({ isElectron: true, getEmbeddedServerStatus: status });
    const done = await watch(waitForEmbeddedPlugins());
    await vi.advanceTimersByTimeAsync(250);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toHaveBeenCalledExactlyOnceWith("listed");
    expect(status).toHaveBeenCalledTimes(3);
  });

  it("keeps checking after a failed call when told the plugins were pending before", async () => {
    vi.useFakeTimers();
    const status = vi
      .fn()
      .mockRejectedValueOnce(new Error("main process busy"))
      .mockResolvedValue({ pluginsListed: true, failure: null });
    setElectronAPI({ isElectron: true, getEmbeddedServerStatus: status });
    const done = await watch(waitForEmbeddedPlugins(2_000, true));
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(250);
    expect(done).toHaveBeenCalledExactlyOnceWith("listed");
  });

  it("lets a later wait succeed after a call that never answered", async () => {
    vi.useFakeTimers();
    const status = vi
      .fn()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValue({ pluginsListed: true, failure: null });
    setElectronAPI({ isElectron: true, getEmbeddedServerStatus: status });
    const first = await watch(waitForEmbeddedPlugins(2_000, true));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(first).toHaveBeenCalledExactlyOnceWith("pending");
    expect(
      await watch(waitForEmbeddedPlugins(2_000, true)),
    ).toHaveBeenCalledWith("listed");
  });

  it("does not wait in dev, on a main process that does not report it, or when the call fails", async () => {
    vi.useFakeTimers();
    serverReports({ pluginsListed: null, failure: null });
    expect(await watch(waitForEmbeddedPlugins())).toHaveBeenCalledWith(
      "listed",
    );
    serverReports({ failure: null });
    expect(await watch(waitForEmbeddedPlugins())).toHaveBeenCalledWith(
      "listed",
    );
    setElectronAPI({
      isElectron: true,
      getEmbeddedServerStatus: vi.fn(async () => {
        throw new Error("no handler");
      }),
    });
    expect(await watch(waitForEmbeddedPlugins())).toHaveBeenCalledWith(
      "listed",
    );
  });
});
