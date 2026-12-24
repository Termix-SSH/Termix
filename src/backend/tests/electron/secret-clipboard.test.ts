import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { createSecretClipboard, historyMarks } = createRequire(import.meta.url)(
  "../../../../electron/secret-clipboard.cjs",
);

class Item {
  constructor(readonly data: Record<string, unknown>) {}
}

function setup(platform = "win32") {
  let content = "";
  const clipboard = {
    write: vi.fn(async ([item]: Item[]) => {
      content = String(item.data["text/plain"]);
    }),
    writeText: vi.fn(async (text: string) => {
      content = text;
    }),
    readText: vi.fn(async () => content),
    clear: vi.fn(() => {
      content = "";
    }),
  };
  const log = vi.fn();
  return {
    clipboard,
    log,
    copied: () => content,
    copyElsewhere: (text: string) => (content = text),
    secret: createSecretClipboard({
      clipboard,
      ClipboardItem: Item,
      platform,
      log,
    }),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("a copied password", () => {
  it("leaves the clipboard after the set time", async () => {
    const s = setup();
    await s.secret.write("one", 30);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(s.copied()).toBe("one");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.copied()).toBe("");
  });

  it("is left out of it when something else was copied since", async () => {
    const s = setup();
    await s.secret.write("one", 30);
    s.copyElsewhere("mine");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.copied()).toBe("mine");
    expect(s.clipboard.clear).not.toHaveBeenCalled();
  });

  it("starts the time again with the next one", async () => {
    const s = setup();
    await s.secret.write("one", 30);
    await vi.advanceTimersByTimeAsync(20_000);
    await s.secret.write("two", 30);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.copied()).toBe("two");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.copied()).toBe("");
  });

  it("stays when clearing is off, and goes at once when the app quits", async () => {
    const s = setup();
    await s.secret.write("one", 0);
    await vi.advanceTimersByTimeAsync(3_600_000);
    await s.secret.clear();
    expect(s.copied()).toBe("one");
    await s.secret.write("two", 300);
    await s.secret.clear();
    expect(s.copied()).toBe("");
  });

  it("carries the marks clipboard history looks for", async () => {
    const s = setup();
    await s.secret.write("one", 0);
    const [[[item]]] = s.clipboard.write.mock.calls;
    const names = Object.keys(item.data);
    for (const format of [
      "ExcludeClipboardContentFromMonitorProcessing",
      "CanIncludeInClipboardHistory",
      "CanUploadToCloudClipboard",
    ]) {
      const name = names.find((each) => each.includes(`"${format}"`));
      const value = item.data[name!] as Blob;
      expect([...new Uint8Array(await value.arrayBuffer())]).toEqual([
        0, 0, 0, 0,
      ]);
    }
    expect(Object.keys(historyMarks("darwin"))[0]).toContain("ConcealedType");
    expect(Object.keys(historyMarks("linux"))[0]).toContain(
      "x-kde-passwordManagerHint",
    );
  });

  it("is still copied where the marks are refused, and never logged", async () => {
    const s = setup();
    s.clipboard.write.mockRejectedValueOnce(new Error("no"));
    await s.secret.write("one", 5);
    expect(s.copied()).toBe("one");
    s.clipboard.readText.mockRejectedValueOnce(new Error("one"));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.log).toHaveBeenCalledOnce();
    expect(JSON.stringify(s.log.mock.calls)).not.toContain('one"');
  });
});
