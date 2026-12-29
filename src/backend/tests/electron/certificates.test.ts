import fs from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { electronSources, fakeElectron, fakeState } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  isInvalidCertificateAllowedForUrl,
  registerCertificateEvents,
} = require("../../../../electron/certificates.cjs");
const { setLinkedServer } = require("../../../../electron/linked-server.cjs");

const ORIGIN = "https://termix.example";
const TERMINAL = "wss://termix.example/plugin-ws/ssh-terminal/terminal";

afterEach(() => {
  setLinkedServer(null);
  vi.unstubAllEnvs();
});

describe("which bad certificates are allowed", () => {
  beforeEach(() => vi.stubEnv("ENABLE_INSECURE_MODE", ""));

  it("covers WebSockets to the linked server", () => {
    setLinkedServer({ origin: ORIGIN, allowInvalidCertificate: true });
    expect(isInvalidCertificateAllowedForUrl(TERMINAL)).toBe(true);
  });

  it.each([
    "ws://termix.example/relay",
    "wss://termix.example:8443/relay",
    "wss://elsewhere.example/relay",
    "not a url",
  ])("keeps verifying %s", (url) => {
    setLinkedServer({ origin: ORIGIN, allowInvalidCertificate: true });
    expect(isInvalidCertificateAllowedForUrl(url)).toBe(false);
  });

  it("keeps verifying when the link does not allow it, or there is none", () => {
    setLinkedServer({ origin: ORIGIN, allowInvalidCertificate: false });
    expect(isInvalidCertificateAllowedForUrl(TERMINAL)).toBe(false);
    setLinkedServer(null);
    expect(isInvalidCertificateAllowedForUrl(TERMINAL)).toBe(false);
  });

  it.each([
    ["https://localhost/", true],
    ["https://10.1.2.3/", true],
    ["https://172.16.0.1/", true],
    ["https://172.32.0.1/", false],
    ["https://192.168.1.1:8443/", true],
    ["https://169.254.1.1/", true],
    ["https://8.8.8.8/", false],
    ["https://[fd00::1]/", true],
    ["https://[2001:db8::1]/", false],
  ])("knows a private address: %s", (url, allowed) => {
    expect(isInvalidCertificateAllowedForUrl(url)).toBe(allowed);
  });

  it("allows everything only in insecure mode", () => {
    vi.stubEnv("ENABLE_INSECURE_MODE", "true");
    expect(isInvalidCertificateAllowedForUrl("https://x.example/")).toBe(true);
  });
});

function harness() {
  const electron = fakeElectron();
  const isolatedWindows = { handleCertificateError: vi.fn(() => false) };
  const embeddedViews = {
    handleCertificateError: vi.fn(() => false),
    handleLogin: vi.fn(() => false),
  };
  registerCertificateEvents({
    electron,
    state: fakeState(),
    isolatedWindows,
    embeddedViews,
    log: vi.fn(),
  });
  const event = { preventDefault: vi.fn() };
  const callback = vi.fn();
  return { electron, isolatedWindows, embeddedViews, event, callback };
}

describe("certificate errors", () => {
  it("lets a web view decide first, by its grant", () => {
    const h = harness();
    h.embeddedViews.handleCertificateError.mockReturnValue(true);
    const contents = {};
    h.electron.app.emit(
      "certificate-error",
      h.event,
      contents,
      "https://10.0.0.1/",
      "ERR",
      {},
      h.callback,
    );
    expect(h.embeddedViews.handleCertificateError).toHaveBeenCalledWith(
      h.event,
      contents,
      "https://10.0.0.1/",
      h.callback,
      {},
    );
    expect(h.callback).not.toHaveBeenCalled();
  });

  it("refuses a public server and allows a private one", () => {
    const h = harness();
    const emit = (url: string) =>
      h.electron.app.emit(
        "certificate-error",
        h.event,
        {},
        url,
        "ERR",
        undefined,
        h.callback,
      );
    emit("https://evil.example/");
    expect(h.callback).toHaveBeenLastCalledWith(false);
    expect(h.event.preventDefault).not.toHaveBeenCalled();
    emit("https://192.168.1.4/");
    expect(h.callback).toHaveBeenLastCalledWith(true);
    expect(h.event.preventDefault).toHaveBeenCalledOnce();
  });

  it("has no way for the page to trust an origin", () => {
    const preload = fs.readFileSync("electron/preload.js", "utf8");
    for (const source of [electronSources(), preload]) {
      expect(source).not.toContain("allow-invalid-certificate-for-origin");
    }
    expect(preload).not.toContain("web-view-grant");
  });
});

describe("the client certificate for the linked server", () => {
  const cert = (name: string) => ({ subjectName: name, fingerprint: name });
  const ask = async (
    h: ReturnType<typeof harness>,
    url: string,
    list: object[],
  ) => {
    const callback = vi.fn();
    h.electron.app.emit(
      "select-client-certificate",
      h.event,
      {},
      url,
      list,
      callback,
    );
    await new Promise((resolve) => setImmediate(resolve));
    return callback;
  };

  beforeEach(() => setLinkedServer({ origin: ORIGIN }));

  it("offers none to any other server", async () => {
    const h = harness();
    const callback = await ask(h, "https://x.example/", [cert("a")]);
    expect(callback).not.toHaveBeenCalled();
    expect(h.event.preventDefault).not.toHaveBeenCalled();
  });

  it("uses the only one, and asks between more just once", async () => {
    const h = harness();
    expect(await ask(h, ORIGIN, [cert("only")])).toHaveBeenCalledWith(
      cert("only"),
    );
    const other = harness();
    const list = [cert("a"), cert("b")];
    other.electron.dialog.showMessageBox.mockResolvedValue({ response: 1 });
    expect(await ask(other, ORIGIN, list)).toHaveBeenCalledWith(cert("b"));
    expect(await ask(other, ORIGIN, list)).toHaveBeenCalledWith(cert("b"));
    expect(other.electron.dialog.showMessageBox).toHaveBeenCalledOnce();
  });

  it("asks once for requests that come together", async () => {
    const h = harness();
    const list = [cert("a"), cert("b")];
    h.electron.dialog.showMessageBox.mockResolvedValue({ response: 0 });
    const answers = await Promise.all([
      ask(h, ORIGIN, list),
      ask(h, ORIGIN, list),
    ]);
    expect(h.electron.dialog.showMessageBox).toHaveBeenCalledOnce();
    for (const answer of answers) {
      expect(answer).toHaveBeenCalledWith(cert("a"));
    }
    const other = harness();
    other.electron.dialog.showMessageBox.mockRejectedValue(new Error("gone"));
    expect(await ask(other, ORIGIN, list)).toHaveBeenCalledWith(undefined);
  });

  it("sends none on Cancel, also with more certificates than buttons", async () => {
    const h = harness();
    const list = Array.from({ length: 12 }, (_, i) => cert(`cert ${i}`));
    h.electron.dialog.showMessageBox.mockImplementation((async (options: {
      buttons: string[];
      cancelId: number;
    }) => {
      expect(options.buttons[options.cancelId]).toBe("Cancel");
      return { response: options.cancelId };
    }) as never);
    expect(await ask(h, ORIGIN, list)).toHaveBeenCalledWith(undefined);
  });
});

describe("basic auth in front of the linked server", () => {
  it("answers for the linked server only, and after the web views", () => {
    setLinkedServer({
      origin: ORIGIN,
      basicAuth: { username: "gate", password: "pw" },
    });
    const h = harness();
    const login = (url: string) =>
      h.electron.app.emit("login", h.event, {}, { url }, {}, h.callback);
    login("https://x.example/");
    expect(h.callback).not.toHaveBeenCalled();
    login(`${ORIGIN}/`);
    expect(h.callback).toHaveBeenCalledWith("gate", "pw");
    h.embeddedViews.handleLogin.mockReturnValue(true);
    login(`${ORIGIN}/`);
    expect(h.callback).toHaveBeenCalledOnce();
  });
});
