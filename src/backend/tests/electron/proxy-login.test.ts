import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const proxyLogin = require("../../../../electron/proxy-login.cjs") as {
  proxyLoginBase: (value: unknown) => string | null;
  cookieHeader: (cookies: unknown) => string;
  signInThroughProxy: (options: Record<string, unknown>) => Promise<{
    cookie?: string;
    cancelled?: boolean;
    error?: string;
  }>;
};

function fakeElectron(answers: boolean[], cookies: unknown[]) {
  const contents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(),
  });
  let destroyed = false;
  const win = Object.assign(new EventEmitter(), {
    webContents: contents,
    isDestroyed: () => destroyed,
    close: vi.fn(() => {
      destroyed = true;
      win.emit("closed");
    }),
    loadURL: vi.fn(async () => {}),
  });
  const ses = {
    fetch: vi.fn(async () => {
      const ok = answers.shift() ?? false;
      return {
        status: ok ? 200 : 302,
        headers: new Headers(ok ? { "content-type": "application/json" } : {}),
      };
    }),
    cookies: { get: vi.fn(async () => cookies) },
    clearStorageData: vi.fn(async () => {}),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    on: vi.fn(),
  };
  const options: Record<string, unknown> = {};
  class BrowserWindow {
    constructor(opts: Record<string, unknown>) {
      Object.assign(options, opts);
      return win;
    }
  }
  const session = { fromPartition: vi.fn(() => ses) };
  return { BrowserWindow, session, win, ses, options };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("proxy sign in (#1957)", () => {
  it("only takes http(s) server addresses", () => {
    expect(proxyLogin.proxyLoginBase("https://t.example/termix/?a=1")).toBe(
      "https://t.example/termix",
    );
    expect(proxyLogin.proxyLoginBase("file:///etc/passwd")).toBeNull();
    expect(proxyLogin.proxyLoginBase("nope")).toBeNull();
  });

  it("joins the proxy's cookies and leaves Termix's own out", () => {
    expect(
      proxyLogin.cookieHeader([
        { name: "authelia_session", value: "abc" },
        { name: "jwt", value: "tok" },
        { name: "__Host-jwt", value: "tok" },
        { name: "bad", value: "a;b" },
        { name: "other", value: "1" },
      ]),
    ).toBe("authelia_session=abc; other=1");
  });

  it("gives the sign in page no permissions and no downloads", async () => {
    const fake = fakeElectron([], []);
    void proxyLogin.signInThroughProxy({
      BrowserWindow: fake.BrowserWindow,
      session: fake.session,
      serverUrl: "https://t.example",
    });
    const answer = vi.fn();
    fake.ses.setPermissionRequestHandler.mock.calls[0][0](
      null,
      "media",
      answer,
    );
    expect(answer).toHaveBeenCalledWith(false);
    expect(fake.ses.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
    const [event, stop] = fake.ses.on.mock.calls[0];
    expect(event).toBe("will-download");
    const download = { preventDefault: vi.fn() };
    stop(download);
    expect(download.preventDefault).toHaveBeenCalled();
    fake.win.close();
  });

  it("waits for Termix to answer, then hands back the cookie", async () => {
    const fake = fakeElectron(
      [false, true],
      [{ name: "authelia_session", value: "abc" }],
    );
    const result = proxyLogin.signInThroughProxy({
      BrowserWindow: fake.BrowserWindow,
      session: fake.session,
      serverUrl: "https://t.example",
    });
    expect(fake.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
    // The proxy's login page loads first: not done yet.
    fake.win.webContents.emit("did-finish-load");
    await tick();
    expect(fake.win.close).not.toHaveBeenCalled();
    fake.win.webContents.emit("did-finish-load");
    await expect(result).resolves.toEqual({ cookie: "authelia_session=abc" });
    expect(fake.ses.fetch).toHaveBeenCalledWith("https://t.example/health", {
      redirect: "manual",
    });
    expect(fake.ses.clearStorageData).toHaveBeenCalled();
  });

  it("reports a closed window as cancelled", async () => {
    const fake = fakeElectron([], []);
    const result = proxyLogin.signInThroughProxy({
      BrowserWindow: fake.BrowserWindow,
      session: fake.session,
      serverUrl: "https://t.example",
    });
    fake.win.emit("closed");
    await expect(result).resolves.toEqual({ cancelled: true });
  });

  it("refuses an address that is not a web page", async () => {
    const fake = fakeElectron([], []);
    await expect(
      proxyLogin.signInThroughProxy({
        BrowserWindow: fake.BrowserWindow,
        session: fake.session,
        serverUrl: "javascript:alert(1)",
      }),
    ).resolves.toEqual({ error: "Invalid server URL" });
    expect(fake.session.fromPartition).not.toHaveBeenCalled();
  });
});
