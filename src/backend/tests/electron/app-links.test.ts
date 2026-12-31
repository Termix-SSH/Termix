import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FakeWindow, fakeElectron, fakeState } from "./fake-electron";

const { collectLinks, isOnlyInstance, registerLinkScheme } = createRequire(
  import.meta.url,
)("../../../../electron/app-links.cjs");

const url = (link: { url: string }) => link.url;

describe("termix:// links", () => {
  it("collects them from the command line and from macOS before the page listens", () => {
    const { app } = fakeElectron();
    const links = collectLinks(app, fakeState(), {}, [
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
    const links = collectLinks(app, state, {}, []);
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

  it("only says that ssh links are off, and opens .rdp files on macOS", () => {
    const { app } = fakeElectron();
    const links = collectLinks(app, fakeState(), {}, []);
    const event = { preventDefault: vi.fn() };
    app.emit("open-url", event, "ssh://root@box.lan");
    const file = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "termix-rdp-")),
      "office.rdp",
    );
    fs.writeFileSync(file, "full address:s:pc.lan\n");
    app.emit("open-file", event, file);
    app.emit("open-file", event, "/etc/passwd");
    expect(links.take()).toEqual([
      { off: "ssh" },
      {
        connect: expect.objectContaining({
          host: "pc.lan",
          fileName: "office.rdp",
        }),
      },
    ]);
  });

  it("finds a second copy's .rdp file from the folder it was started in", () => {
    const { app } = fakeElectron();
    const state = fakeState();
    const options = { opens: () => true };
    const links = collectLinks(app, state, options, []);
    isOnlyInstance(app, state, links, options);
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "termix-rdp-"));
    fs.writeFileSync(path.join(folder, "pc.rdp"), "full address:s:pc.lan");
    app.emit(
      "second-instance",
      {},
      ["termix", "pc.rdp", "vnc://10.0.0.5:5901"],
      folder,
    );
    expect(links.take()).toEqual([
      { connect: expect.objectContaining({ host: "pc.lan" }) },
      {
        connect: {
          protocol: "vnc",
          from: "link",
          host: "10.0.0.5",
          port: 5901,
        },
      },
    ]);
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
