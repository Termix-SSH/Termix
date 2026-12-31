import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron, fakeSettings, fakeState } from "./fake-electron";

const require = createRequire(import.meta.url);
const autoUpdates = require("../../../../electron/auto-updater.cjs");
const updateVerify = require("../../../../electron/update-verify.cjs");
const file = require.resolve("../../../../electron/update-service.cjs");

const answer = (body: string, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => body,
  json: async () => JSON.parse(body),
  arrayBuffer: async () => new TextEncoder().encode(body).buffer,
});

/** Starts it with the parts it hands to the updater and the verifier caught. */
function start() {
  const updater = { start: vi.fn() };
  const createUpdater = vi
    .spyOn(autoUpdates, "createUpdater")
    .mockReturnValue(updater);
  const createVerifier = vi
    .spyOn(updateVerify, "createReleaseVerifier")
    .mockReturnValue({});
  // It takes the verifier's parts when it loads.
  delete require.cache[file];
  const { startAppUpdater } = require(file);
  const electron = fakeElectron();
  const state = fakeState();
  const desktopSettings = fakeSettings({ updateMode: "never" });
  const result = startAppUpdater({
    electron,
    state,
    desktopSettings,
    sigstoreCache: "/cache",
    log: vi.fn(),
  });
  expect(result).toBe(updater);
  expect(updater.start).toHaveBeenCalledOnce();
  return {
    electron,
    state,
    desktopSettings,
    updater: createUpdater.mock.calls[0][0] as never as Record<string, never>,
    verifier: createVerifier.mock.calls[0][0] as never as Record<string, never>,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  delete require.cache[file];
});

describe("the updater's setup", () => {
  it("asks GitHub for releases and passes a refusal on", async () => {
    const { electron, updater } = start();
    const fetchReleases = updater.fetchReleases as () => Promise<unknown>;
    electron.net.fetch.mockResolvedValue(answer('[{"tag_name":"v1"}]'));
    expect(await fetchReleases()).toEqual([{ tag_name: "v1" }]);
    electron.net.fetch.mockResolvedValue(answer("", 403));
    await expect(fetchReleases()).rejects.toThrow(
      "GitHub releases returned 403",
    );
  });

  it("tells a missing file of a release from a failed download", async () => {
    const { electron, verifier } = start();
    const fetchAsset = verifier.fetchAsset as (
      tag: string,
      name: string,
    ) => Promise<Buffer | null>;
    electron.net.fetch.mockResolvedValue(answer("sums"));
    expect(String(await fetchAsset("v27.1.0", "a b"))).toBe("sums");
    expect(electron.net.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/v27\.1\.0\/a%20b$/),
    );
    electron.net.fetch.mockResolvedValue(answer("", 404));
    expect(await fetchAsset("v1", "x")).toBeNull();
    electron.net.fetch.mockResolvedValue(answer("", 500));
    await expect(fetchAsset("v1", "x")).rejects.toThrow("x returned 500");
  });

  it("refuses a revocation list that is too big", async () => {
    const { electron, verifier } = start();
    const fetchRevocations =
      verifier.fetchRevocations as () => Promise<unknown>;
    electron.net.fetch.mockResolvedValue(answer("{}"));
    expect(await fetchRevocations()).toEqual({});
    electron.net.fetch.mockResolvedValue(answer("x".repeat(1024 * 1024 + 1)));
    await expect(fetchRevocations()).rejects.toThrow("too big");
  });

  it("follows the saved mode, and lets the app quit to install", () => {
    const { updater, desktopSettings, state } = start();
    const call = updater as unknown as Record<
      string,
      (arg?: unknown) => unknown
    >;
    expect(call.getMode()).toBe("never");
    call.saveMode("automatic");
    expect(desktopSettings.saveDesktopSettings).toHaveBeenCalledWith({
      updateMode: "automatic",
    });
    call.beforeInstall();
    expect(state.isQuitting).toBe(true);
    expect(() => call.removeFile("")).not.toThrow();
  });
});
