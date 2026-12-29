import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
  copyImage: vi.fn(async () => true),
  readPicture: vi.fn(async (png: Blob) => ({ png, mark: "mark" })),
}));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("@/lib/clipboard", () => ({ copyImageToClipboard: mocks.copyImage }));
vi.mock("@/features/remote-desktop/local-paste", async (original) => ({
  ...(await original<object>()),
  readPicture: mocks.readPicture,
}));

import { createClipboardSync } from "@/features/remote-desktop/guacamole-clipboard";
import { NOTHING } from "@/features/remote-desktop/local-paste";
import type { SessionClipboard } from "@/features/remote-desktop/session-clipboard";
import {
  keepPicture,
  pasteInto,
  type PasteTarget,
} from "@/features/remote-desktop/session-paste";

const file = { path: "a.txt", file: new File(["a"], "a.txt") };
const FILES = { ...NOTHING, text: "a.txt", files: async () => [file] };
const PICTURE = { ...NOTHING, picture: new Blob(["png"]) };

function target(allowed: object | null = {}) {
  const keys = vi.fn();
  const text = vi.fn();
  const clipboard = allowed && {
    allowed: { filesIn: true, pictureIn: true, ...allowed },
    offer: vi.fn(async () => ""),
    sendPicture: vi.fn(async () => true),
  };
  const made: PasteTarget = {
    client: {
      sendKeyEvent: keys,
      createClipboardStream: () => ({ sendBlob: text, sendEnd: () => {} }),
    },
    clipboard: clipboard as unknown as SessionClipboard | null,
    sync: createClipboardSync(),
    protocol: "rdp",
    t: (key) => key,
  };
  return { made, keys, text, clipboard };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("pasting into a session", () => {
  it("pastes with Shift+Insert in Telnet, where Ctrl+V is a character", async () => {
    const { made, keys, text } = target(null);
    await pasteInto({ ...made, protocol: "telnet" }, { ...NOTHING, text: "x" });
    expect(text).toHaveBeenCalled();
    expect(keys.mock.calls).toEqual([
      [1, 0xffe1],
      [1, 0xff63],
      [0, 0xff63],
      [0, 0xffe1],
    ]);
  });

  it("offers files once and presses the keys each time", async () => {
    const { made, keys, clipboard, text } = target();
    await pasteInto(made, FILES);
    expect(clipboard!.offer).toHaveBeenCalledWith([file]);
    expect(keys).toHaveBeenCalledTimes(4);
    await pasteInto(made, FILES);
    expect(clipboard!.offer).toHaveBeenCalledOnce();
    expect(keys).toHaveBeenCalledTimes(8);
    expect(text).not.toHaveBeenCalled();
  });

  it("says why files were refused and presses nothing", async () => {
    const { made, keys, clipboard } = target();
    clipboard!.offer.mockResolvedValue("count");
    await pasteInto(made, FILES);
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "remoteDesktop.clipboard.tooMany",
    );
    expect(keys).not.toHaveBeenCalled();
    // The next try asks again.
    await pasteInto(made, FILES);
    expect(clipboard!.offer).toHaveBeenCalledTimes(2);
  });

  it("falls back to the names with uploads off, or says so", async () => {
    const { made, text, clipboard } = target({ filesIn: false });
    await pasteInto(made, FILES);
    expect(text).toHaveBeenCalled();
    await pasteInto(made, { ...FILES, text: "" });
    expect(clipboard!.offer).not.toHaveBeenCalled();
    expect(mocks.toast.error).toHaveBeenCalledWith(
      "remoteDesktop.clipboard.filesOff",
    );
  });

  it("prefers text over the picture that came with it", async () => {
    const { made, text, clipboard } = target();
    await pasteInto(made, { ...PICTURE, text: "cells" });
    expect(text).toHaveBeenCalled();
    expect(clipboard!.sendPicture).not.toHaveBeenCalled();
  });

  it("sends a picture once, and says when it can't", async () => {
    const { made, keys, clipboard } = target();
    await pasteInto(made, PICTURE);
    await pasteInto(made, PICTURE);
    expect(clipboard!.sendPicture).toHaveBeenCalledOnce();
    expect(keys).toHaveBeenCalledTimes(8);

    const large = target();
    large.clipboard!.sendPicture.mockResolvedValue(false);
    await pasteInto(large.made, PICTURE);
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      "remoteDesktop.clipboard.pictureTooLarge",
    );
    mocks.readPicture.mockRejectedValueOnce(new Error("broken"));
    await pasteInto(target().made, PICTURE);
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      "remoteDesktop.clipboard.pictureUnreadable",
    );
    expect(large.keys).not.toHaveBeenCalled();
  });

  it("only presses the keys when the session takes nothing else", async () => {
    for (const { made, keys } of [target(null), target({ pictureIn: false })]) {
      await pasteInto(made, PICTURE);
      expect(keys).toHaveBeenCalledTimes(4);
    }
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });
});

describe("a picture copied in the session", () => {
  const png = new Blob(["png"], { type: "image/png" });
  const keep = (sync = createClipboardSync()) =>
    keepPicture(png, sync, (key) => key).then(() => sync);

  it("goes on the clipboard, and isn't sent back", async () => {
    const sync = await keep();
    expect(mocks.copyImage).toHaveBeenCalledOnce();
    expect(sync.shouldSend("mark")).toBe(false);
    expect(mocks.toast.info).not.toHaveBeenCalled();
  });

  it("waits for a click where the browser wants one", async () => {
    vi.stubGlobal("isSecureContext", true);
    mocks.copyImage.mockResolvedValue(false);
    await keep();
    const [, { action }] = mocks.toast.info.mock.lastCall as [
      string,
      { action: { onClick(): void } },
    ];
    action.onClick();
    await vi.waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        "remoteDesktop.clipboard.pictureFailed",
      ),
    );
  });

  it("says that plain HTTP can't take it, and drops a broken one", async () => {
    vi.stubGlobal("isSecureContext", false);
    mocks.copyImage.mockResolvedValue(false);
    await keep();
    expect(mocks.toast.info).toHaveBeenCalledExactlyOnceWith(
      "remoteDesktop.toolbar.screenshotNeedsHttps",
    );
    mocks.readPicture.mockRejectedValueOnce(new Error("broken"));
    await keep();
    expect(mocks.copyImage).toHaveBeenCalledOnce();
  });
});
