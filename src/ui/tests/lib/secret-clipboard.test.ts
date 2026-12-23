import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearAfter,
  copyToClipboard,
  setClearAfter,
} from "../../lib/clipboard";
import "../../lib/secret-clipboard";

const original = {
  clipboard: navigator.clipboard,
  permissions: navigator.permissions,
};
let content = "";
let focused = true;
let allowed: "granted" | "prompt" = "granted";
let needsClick = false;

const clipboard = {
  writeText: vi.fn(async (text: string) => {
    if (needsClick) throw new Error("NotAllowedError");
    content = text;
  }),
  readText: vi.fn(async () => content),
};

function define(name: string, value: unknown) {
  Object.defineProperty(navigator, name, { value, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  content = "";
  focused = true;
  allowed = "granted";
  needsClick = false;
  define("clipboard", clipboard);
  define("permissions", { query: async () => ({ state: allowed }) });
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  document.execCommand = vi.fn(() => false);
});

afterEach(async () => {
  // Ends what a test left waiting.
  await copyToClipboard("end");
  window.dispatchEvent(new Event("focus"));
  await vi.advanceTimersByTimeAsync(600_000);
  delete (window as { electronClipboard?: unknown }).electronClipboard;
  define("clipboard", original.clipboard);
  define("permissions", original.permissions);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

async function copySecret(text = "fixture") {
  await copyToClipboard(text, { secret: true });
  await vi.dynamicImportSettled();
}
const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);

describe("a copied password in the browser", () => {
  it("leaves the clipboard after 30 seconds", async () => {
    await copySecret();
    await wait(29);
    expect(content).toBe("fixture");
    await wait(1);
    expect(content).toBe("");
  });

  it("does nothing for ordinary copies, or when it is off", async () => {
    await copyToClipboard("plain");
    await wait(600);
    expect(content).toBe("plain");
    setClearAfter(0);
    await copySecret();
    await wait(600);
    expect(content).toBe("fixture");
  });

  it("leaves something copied outside Termix alone when it may look", async () => {
    await copySecret();
    content = "from elsewhere";
    await wait(30);
    expect(content).toBe("from elsewhere");
  });

  it("never asks to read, and goes by Termix's own copies then", async () => {
    allowed = "prompt";
    await copySecret();
    await wait(30);
    expect(content).toBe("");
    await copySecret();
    await copyToClipboard("later");
    await wait(30);
    expect(content).toBe("later");
    await copySecret();
    document.dispatchEvent(new Event("copy"));
    content = "selected text";
    await wait(30);
    expect(content).toBe("selected text");
    expect(clipboard.readText).not.toHaveBeenCalled();
  });

  it("waits until Termix is in front", async () => {
    focused = false;
    await copySecret();
    await wait(60);
    expect(content).toBe("fixture");
    focused = true;
    window.dispatchEvent(new Event("focus"));
    await wait(0);
    expect(content).toBe("");
  });

  it("waits for a click where the browser wants one", async () => {
    await copySecret();
    needsClick = true;
    await wait(30);
    expect(content).toBe("fixture");
    needsClick = false;
    window.dispatchEvent(new Event("pointerup"));
    await wait(0);
    expect(content).toBe("");
  });

  it("uses a copy event over plain HTTP", async () => {
    define("clipboard", undefined);
    const setData = vi.fn();
    document.execCommand = vi.fn(() => {
      const event = new Event("copy", { bubbles: true, cancelable: true });
      Object.assign(event, { clipboardData: { setData } });
      document.body.dispatchEvent(event);
      return true;
    });
    await copySecret();
    setData.mockClear();
    await wait(30);
    expect(setData).toHaveBeenCalledExactlyOnceWith("text/plain", "");
  });

  it("lets the desktop app do it", async () => {
    const writeSecret = vi.fn(async () => true);
    const writeText = vi.fn(async () => true);
    Object.assign(window, {
      electronClipboard: { writeText, readText: async () => "", writeSecret },
    });
    setClearAfter(60);
    await copySecret();
    expect(writeSecret).toHaveBeenCalledExactlyOnceWith("fixture", 60);
    await wait(120);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("falls back to 30 seconds for a damaged setting", () => {
    localStorage.setItem("termix.clearCopiedSecrets", "soon");
    expect(clearAfter()).toBe(30);
  });
});

describe("copying a command", () => {
  const copyCommand = async (text: string) => {
    await copyToClipboard(text, { secret: "check" });
    await vi.dynamicImportSettled();
  };

  it("clears one that holds a password and leaves the others", async () => {
    await copyCommand("mysql -phunter2x");
    expect(content).toBe("mysql -phunter2x");
    await wait(31);
    expect(content).toBe("");
    await copyCommand("ls -la");
    await wait(31);
    expect(content).toBe("ls -la");
  });

  it("marks only the one with a password in the desktop app", async () => {
    const app = { writeText: vi.fn(), writeSecret: vi.fn() };
    (window as { electronClipboard?: unknown }).electronClipboard = app;
    await copyCommand("ls -la");
    expect(app.writeSecret).not.toHaveBeenCalled();
    await copyCommand("mysql -phunter2x");
    expect(app.writeSecret).toHaveBeenCalledWith("mysql -phunter2x", 30);
  });
});
