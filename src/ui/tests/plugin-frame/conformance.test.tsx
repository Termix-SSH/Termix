// One check per browser feature a plugin page needs. The sandbox takes each
// away from the frame, so each has a stand-in; these keep the stand-ins and
// the policy from drifting. scripts/frame-conformance/run.mjs runs the same
// list in real browsers on the Lab.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { connectShims, installShims } from "@/plugin-frame/shims";
import { installFormSubmitShim } from "@/plugin-frame/form-submit";
import { installMenuResizeShim } from "@/plugin-frame/menu-resize";
import { installFrameIframeAuth } from "@/plugin-frame/net";
import { frameAllowFor } from "@/plugin-host/frames/frame-allow";
import { SANDBOX } from "@/plugin-host/frames/PluginFrameView";
import { settleFrameFocus } from "@/plugin-host/frames/frame-focus";

const BASE = "http://termix.test";
const API_ROOT = `${BASE}/plugin-api/demo`;
const target = {
  saveStorage: vi.fn(),
  openUrl: vi.fn(),
  download: vi.fn(),
  apiRoot: API_ROOT,
  downloadUrl: vi.fn(),
  writeClipboard: vi.fn(async () => {}),
  readClipboard: vi.fn(async () => "from shell"),
  readClipboardItems: vi.fn(async () => []),
};

beforeAll(() => {
  let count = 0;
  URL.createObjectURL = () => `blob:null/${++count}`;
  URL.revokeObjectURL = () => {};
  installShims();
  connectShims(target);
});

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = "";
});

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/158.0 Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; rv:140.0) Gecko Firefox/140.0";

describe("plugin frame conformance", () => {
  it("sandbox: scripts only, nothing else", () => {
    expect(SANDBOX).toBe("allow-scripts");
  });

  it("permissions: clipboard write and local network, focus only for panes", () => {
    const allow = frameAllowFor(CHROME) ?? "";
    expect(allow).toContain("clipboard-write");
    expect(allow).toContain("local-network-access *");
    expect(allow).toContain("loopback-network *");
    expect(allow).not.toContain("focus-without-user-activation");
    expect(frameAllowFor(CHROME, { focus: true })).toContain(
      "focus-without-user-activation *",
    );
    expect(frameAllowFor(FIREFOX)).toBeUndefined();
  });

  it("small download: a link the page never added still reaches the shell", () => {
    const file = new Blob(["x"]);
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "a.txt";
    link.click();
    URL.revokeObjectURL(url);
    expect(target.download).toHaveBeenCalledWith(file, "a.txt");
  });

  it("big download: a link to the plugin's own route goes to the shell", () => {
    const link = document.createElement("a");
    link.href = `${API_ROOT}/file?size=1`;
    link.download = "big.bin";
    link.click();
    expect(target.downloadUrl).toHaveBeenCalledWith("/file?size=1", "big.bin");
  });

  it("form submit: Enter fires the submit the sandbox drops", () => {
    vi.useFakeTimers();
    const stop = installFormSubmitShim(window);
    document.body.innerHTML = `<form><input id="q" /></form>`;
    const submitted = vi.fn((event: Event) => event.preventDefault());
    document.querySelector("form")!.addEventListener("submit", submitted);
    document
      .querySelector("#q")!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    vi.runAllTimers();
    stop();
    vi.useRealTimers();
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("focus: a hidden tab frame lets go and the shown one takes it", () => {
    const make = (shown: boolean) => {
      const frame = document.createElement("iframe");
      frame.setAttribute("data-plugin-frame", "demo");
      frame.setAttribute("data-frame-tab", "");
      frame.checkVisibility = () => shown;
      document.body.appendChild(frame);
      return frame;
    };
    const hidden = make(false);
    const shown = make(true);
    hidden.focus();
    settleFrameFocus();
    expect(document.activeElement).toBe(shown);
  });

  it("links: window.open and target=_blank open in the shell", () => {
    window.open("https://example.com/a");
    const link = document.createElement("a");
    link.href = "https://example.com/b";
    link.target = "_blank";
    link.click();
    expect(target.openUrl).toHaveBeenCalledWith("https://example.com/a");
    expect(target.openUrl).toHaveBeenCalledWith("https://example.com/b");
  });

  it("clipboard: read and write go through the shell", async () => {
    await navigator.clipboard.writeText("copied");
    expect(target.writeClipboard).toHaveBeenCalledWith("copied");
    await expect(navigator.clipboard.readText()).resolves.toBe("from shell");
  });

  it("popovers: a height only resize with a menu open never reaches it", () => {
    const stop = installMenuResizeShim(window);
    const seen = vi.fn();
    window.addEventListener("resize", seen);
    document.body.innerHTML = `<div data-radix-popper-content-wrapper></div>`;
    window.dispatchEvent(new Event("resize"));
    expect(seen).not.toHaveBeenCalled();
    document.body.innerHTML = "";
    window.dispatchEvent(new Event("resize"));
    expect(seen).toHaveBeenCalledTimes(1);
    window.removeEventListener("resize", seen);
    stop();
  });

  it("nested frames: an own route gets the frame token, other sites do not", () => {
    const stop = installFrameIframeAuth({
      pluginId: "demo",
      baseUrl: BASE,
      token: async () => "tok",
      peekToken: () => "tok",
    });
    const own = document.createElement("iframe");
    own.src = `${API_ROOT}/page`;
    const other = document.createElement("iframe");
    other.src = "https://example.com/page";
    stop();
    expect(own.src).toContain("_frameToken=tok");
    expect(other.src).not.toContain("_frameToken");
  });
});
