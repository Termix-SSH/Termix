import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { FakeWindow, fakeElectron, fakeState } from "./fake-electron";

const { collectLinks, isOnlyInstance, registerLinkScheme } = createRequire(
  import.meta.url,
)("../../../../electron/app-links.cjs");

const url = (link: { url: string }) => link.url;

describe("termix:// links", () => {
  it("collects them from the command line and from macOS before the page listens", () => {
    const { app } = fakeElectron();
    const links = collectLinks(app, fakeState(), [
      "termix",
      "termix://host/1",
      "file:///etc/passwd",
    ]);
    const event = { preventDefault: vi.fn() };
    app.emit("open-url", event, "termix://host/2");
    app.emit("open-url", event, "https://evil.example/");
    expect(event.preventDefault).toHaveBeenCalledTimes(2);
    expect(links.take().map(url)).toEqual([
      "termix://host/1",
      "termix://host/2",
    ]);
  });

  it("hands a second copy's links to the first and shows its window", () => {
    const { app } = fakeElectron();
    const window = new FakeWindow();
    window.minimized = true;
    const state = fakeState({ mainWindow: window });
    const links = collectLinks(app, state, []);
    expect(isOnlyInstance(app, state, links)).toBe(true);
    app.emit("second-instance", {}, ["termix", "termix://host/3"]);
    expect(links.take().map(url)).toEqual(["termix://host/3"]);
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it("knows when it is the second copy", () => {
    const { app } = fakeElectron();
    app.requestSingleInstanceLock.mockReturnValue(false);
    expect(isOnlyInstance(app, fakeState(), { push: vi.fn() })).toBe(false);
    expect(app.listenerCount("second-instance")).toBe(0);
  });

  it("goes on when the system refuses the link scheme", () => {
    const { app } = fakeElectron();
    const log = vi.fn();
    registerLinkScheme(app, log);
    expect(app.setAsDefaultProtocolClient).toHaveBeenCalledWith("termix");
    app.setAsDefaultProtocolClient.mockImplementation(() => {
      throw new Error("denied");
    });
    registerLinkScheme(app, log);
    expect(log).toHaveBeenCalledOnce();
  });
});
