import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeElectron } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createBackendRequests,
} = require("../../../../electron/backend-requests.cjs");
const linkedServer = require("../../../../electron/linked-server.cjs");

function harness() {
  const electron = fakeElectron();
  const deps = {
    electron,
    isolatedWindows: { open: vi.fn(() => ({ opened: true })) },
    embeddedViews: { addGrant: vi.fn(() => ({ grant: "g" })) },
    settingsFile: { externalEditor: vi.fn(() => null) },
    isLocked: vi.fn(() => false),
    bundledNode: vi.fn(() => "/runtime/node"),
    log: vi.fn(),
  };
  const handle = createBackendRequests(deps);
  const ask = async (channel: string, payload?: unknown) => {
    const send = vi.fn();
    await handle(
      { type: "backend-request", id: "7", channel, payload },
      { send },
    );
    expect(send).toHaveBeenCalledOnce();
    const { type, id, ...answer } = send.mock.calls[0][0];
    expect([type, id]).toEqual(["backend-response", "7"]);
    return answer;
  };
  return { ...deps, handle, ask };
}

afterEach(() => linkedServer.setLinkedServer(null));

describe("what the backend may ask of main", () => {
  it("shows nothing while the app is locked, and still answers the rest", async () => {
    const { ask, isLocked, isolatedWindows, electron } = harness();
    isLocked.mockReturnValue(true);
    for (const channel of [
      "open-isolated-window",
      "shell-show-item",
      "shell-open-path",
      "shell-open-editor",
      "open-remote-desktop",
    ]) {
      expect(await ask(channel, { path: "/tmp/a" })).toEqual({
        ok: false,
        error: "Termix is locked",
      });
    }
    expect(isolatedWindows.open).not.toHaveBeenCalled();
    expect(electron.shell.openPath).not.toHaveBeenCalled();
    expect((await ask("web-view-grant", {})).ok).toBe(true);
  });

  it("passes windows and web view grants on", async () => {
    const { ask, isolatedWindows, embeddedViews } = harness();
    expect(await ask("open-isolated-window", { url: "x" })).toEqual({
      ok: true,
      result: { opened: true },
    });
    expect(isolatedWindows.open).toHaveBeenCalledWith({ url: "x" });
    await ask("web-view-grant", { origin: "y" });
    expect(embeddedViews.addGrant).toHaveBeenCalledWith({ origin: "y" });
  });

  it("ignores other messages, and answers an unknown channel with an error", async () => {
    const { handle, ask } = harness();
    const send = vi.fn();
    await handle({ type: "backend-ready" }, { send });
    await handle(null, { send });
    expect(send).not.toHaveBeenCalled();
    for (const channel of ["nope", "constructor", "toString"]) {
      expect(await ask(channel)).toEqual({
        ok: false,
        error: `Unknown backend request channel: ${channel}`,
      });
    }
  });

  it("opens, shows and trashes only plain absolute paths", async () => {
    const { ask, electron } = harness();
    for (const path of [
      "relative/file",
      "https://evil.example/x",
      "/a\0b",
      "",
      42,
      "/" + "x".repeat(5000),
    ]) {
      for (const channel of [
        "shell-trash-item",
        "shell-show-item",
        "shell-open-path",
        "shell-open-editor",
      ]) {
        expect(await ask(channel, { path })).toEqual({
          ok: false,
          error: "Bad path",
        });
      }
    }
    await ask("shell-trash-item", { path: "/home/a/../b" });
    expect(electron.shell.trashItem).toHaveBeenCalledWith("/home/b");
    await ask("shell-show-item", { path: "/home/b" });
    expect(electron.shell.showItemInFolder).toHaveBeenCalledWith("/home/b");
    electron.shell.openPath.mockResolvedValue("no app for it");
    expect(await ask("shell-open-path", { path: "/home/b" })).toEqual({
      ok: true,
      result: { success: false, error: "no app for it" },
    });
  });

  it("takes the linked server's config, and null to unlink", async () => {
    const { ask } = harness();
    await ask("sync-proxy-config", { origin: "https://termix.example" });
    expect(linkedServer.getLinkedServer()).toMatchObject({
      origin: "https://termix.example",
    });
    expect((await ask("sync-proxy-config", "x")).ok).toBe(false);
    await ask("sync-proxy-config", null);
    expect(linkedServer.getLinkedServer()).toBeNull();
  });

  it("looks up the system's proxy for web addresses only", async () => {
    const { ask, electron } = harness();
    const { resolveProxy } = electron.session.defaultSession;
    resolveProxy.mockResolvedValue("PROXY proxy.example:3128");
    expect((await ask("resolve-proxy", { url: "https://x.example/" })).ok).toBe(
      true,
    );
    expect(resolveProxy).toHaveBeenCalledOnce();
    expect((await ask("resolve-proxy", { url: "file:///etc" })).ok).toBe(false);
    expect(resolveProxy).toHaveBeenCalledOnce();
  });

  it("does not fall over when the backend is gone before the answer", async () => {
    const { handle, log } = harness();
    await handle(
      { type: "backend-request", id: "1", channel: "nope" },
      {
        send: () => {
          throw new Error("gone");
        },
      },
    );
    expect(log).toHaveBeenCalledWith(
      "Failed to reply to backend request:",
      "gone",
    );
  });
});

describe("alerts for the system to show", () => {
  it("names the checked Node, also while locked", async () => {
    const h = harness();
    h.isLocked.mockReturnValue(true);
    expect(await h.ask("bundled-node")).toEqual({
      ok: true,
      result: "/runtime/node",
    });
  });

  it("passes them on, also while locked, and clears by origin", async () => {
    const made = harness();
    const notify = { show: vi.fn(() => true), clear: vi.fn() };
    const handle = createBackendRequests({ ...made, notify });
    made.isLocked.mockReturnValue(true);
    const send = vi.fn();
    const ask = (channel: string, payload: unknown) =>
      handle({ type: "backend-request", id: "1", channel, payload }, { send });
    await ask("system-notification", { title: "x" });
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({ result: { shown: true } }),
    );
    await ask("system-notification-clear", { origin: "linked" });
    await ask("system-notification-clear", {});
    expect(notify.clear.mock.calls).toEqual([["linked"], ["local"]]);
  });
});
