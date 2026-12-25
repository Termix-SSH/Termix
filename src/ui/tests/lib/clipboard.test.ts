import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  copyToClipboard,
  readFromClipboard,
  readImageFromClipboard,
} from "../../lib/clipboard";

describe("copyToClipboard", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    delete (window as { electronClipboard?: unknown }).electronClipboard;
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  function setClipboard(value: unknown) {
    Object.defineProperty(navigator, "clipboard", {
      value,
      configurable: true,
    });
  }

  it("uses the electron bridge when present", async () => {
    const writeText = vi.fn().mockResolvedValue(true);
    (window as { electronClipboard?: unknown }).electronClipboard = {
      writeText,
      readText: vi.fn(),
    };

    const ok = await copyToClipboard("hello");

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("uses navigator.clipboard when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });

    const ok = await copyToClipboard("world");

    expect(ok).toBe(true);
    expect(writeText).toHaveBeenCalledWith("world");
  });

  it("falls back to execCommand when navigator.clipboard is undefined (Brave / non-HTTPS)", async () => {
    setClipboard(undefined);
    const execCommand = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: typeof execCommand }).execCommand =
      execCommand;

    const ok = await copyToClipboard("fallback");

    expect(ok).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("copies selected text inside a modal menu and restores focus", async () => {
    setClipboard(undefined);
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    const item = menu.appendChild(document.createElement("button"));
    document.body.appendChild(menu);
    item.focus();
    const trap = (event: FocusEvent) => {
      if (!menu.contains(event.target as Node)) item.focus();
    };
    document.addEventListener("focusin", trap);
    const execCommand = vi.fn(() => {
      const field = document.activeElement;
      return (
        field instanceof HTMLTextAreaElement &&
        menu.contains(field) &&
        field.value.slice(field.selectionStart, field.selectionEnd) ===
          "public key"
      );
    });
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
      writable: true,
    });
    try {
      expect(await copyToClipboard("public key")).toBe(true);
      expect(execCommand).toHaveBeenCalledWith("copy");
      expect(document.activeElement).toBe(item);
      expect(menu.querySelector("textarea")).toBeNull();
    } finally {
      document.removeEventListener("focusin", trap);
      menu.remove();
    }
  });

  it("falls back to execCommand when the async write throws", async () => {
    setClipboard({
      writeText: vi.fn().mockRejectedValue(new Error("denied")),
    });
    const execCommand = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: typeof execCommand }).execCommand =
      execCommand;

    const ok = await copyToClipboard("retry");

    expect(ok).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("returns false when every approach fails", async () => {
    setClipboard(undefined);
    (document as unknown as { execCommand: () => boolean }).execCommand =
      () => {
        throw new Error("no execCommand");
      };

    const ok = await copyToClipboard("nope");

    expect(ok).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("readFromClipboard", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    delete (window as { electronClipboard?: unknown }).electronClipboard;
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: originalClipboard,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  function setClipboard(value: unknown) {
    Object.defineProperty(navigator, "clipboard", {
      value,
      configurable: true,
    });
  }

  it("uses the electron bridge when present", async () => {
    const readText = vi.fn().mockResolvedValue("hello");
    (window as { electronClipboard?: unknown }).electronClipboard = {
      writeText: vi.fn(),
      readText,
    };

    const text = await readFromClipboard();

    expect(text).toBe("hello");
    expect(readText).toHaveBeenCalled();
  });

  it("uses navigator.clipboard when available", async () => {
    const readText = vi.fn().mockResolvedValue("world");
    setClipboard({ readText });

    const text = await readFromClipboard();

    expect(text).toBe("world");
    expect(readText).toHaveBeenCalled();
  });

  it("falls back to execCommand when navigator.clipboard.readText is undefined (non-HTTPS)", async () => {
    setClipboard({});
    const execCommand = vi.fn().mockImplementation((command: string) => {
      if (command === "paste") {
        const active = document.activeElement as HTMLTextAreaElement;
        active.value = "fallback";
        return true;
      }
      return false;
    });
    (document as unknown as { execCommand: typeof execCommand }).execCommand =
      execCommand;

    const text = await readFromClipboard();

    expect(text).toBe("fallback");
    expect(execCommand).toHaveBeenCalledWith("paste");
  });

  it("falls back to execCommand when the async read throws", async () => {
    setClipboard({
      readText: vi.fn().mockRejectedValue(new Error("denied")),
    });
    const execCommand = vi.fn().mockImplementation((command: string) => {
      if (command === "paste") {
        const active = document.activeElement as HTMLTextAreaElement;
        active.value = "retry";
        return true;
      }
      return false;
    });
    (document as unknown as { execCommand: typeof execCommand }).execCommand =
      execCommand;

    const text = await readFromClipboard();

    expect(text).toBe("retry");
    expect(execCommand).toHaveBeenCalledWith("paste");
  });

  it("returns an empty string when every approach fails", async () => {
    setClipboard({});
    (document as unknown as { execCommand: () => boolean }).execCommand = () =>
      false;

    const text = await readFromClipboard();

    expect(text).toBe("");
  });
});

describe("readImageFromClipboard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("finds the picture among what was copied", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    const items = [
      { types: ["text/html"], getType: vi.fn() },
      { types: ["text/html", "image/png"], getType: async () => png },
    ];
    vi.stubGlobal("navigator", { clipboard: { read: async () => items } });
    expect(await readImageFromClipboard()).toBe(png);
    vi.stubGlobal("navigator", {
      clipboard: { read: async () => items.slice(0, 1) },
    });
    expect(await readImageFromClipboard()).toBeNull();
  });

  it("is nothing where the browser doesn't allow it", async () => {
    vi.stubGlobal("navigator", {});
    expect(await readImageFromClipboard()).toBeNull();
  });
});
