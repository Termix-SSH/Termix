import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  connectShims,
  installShims,
  type ShimTarget,
} from "@/plugin-frame/shims";

const png = new Blob(["png"], { type: "image/png" });
const readClipboardItems = vi.fn<ShimTarget["readClipboardItems"]>();
const download = vi.fn<ShimTarget["download"]>();
const openUrl = vi.fn<ShimTarget["openUrl"]>();
const downloadUrl = vi.fn<ShimTarget["downloadUrl"]>();
const API_ROOT = "http://termix.test/plugin-api/demo";
let urlCount = 0;

beforeAll(() => {
  // jsdom has no object URLs.
  URL.createObjectURL = () => `blob:null/${++urlCount}`;
  URL.revokeObjectURL = () => {};
  installShims();
  connectShims({
    saveStorage: () => {},
    openUrl,
    download,
    apiRoot: API_ROOT,
    downloadUrl,
    writeClipboard: async () => {},
    readClipboard: async () => "",
    readClipboardItems,
  });
});

afterEach(() => {
  readClipboardItems.mockReset();
  download.mockReset();
  downloadUrl.mockReset();
  openUrl.mockReset();
  vi.unstubAllGlobals();
});

describe("clipboard in a frame", () => {
  it("reads a picture through the shell", async () => {
    readClipboardItems.mockResolvedValue([
      { "image/png": png, "text/html": "<b>not a blob</b>" },
      "junk",
      {},
    ]);
    const items = await navigator.clipboard.read();
    expect(items).toHaveLength(1);
    expect(items[0].types).toEqual(["image/png"]);
    await expect(items[0].getType("image/png")).resolves.toBe(png);
    await expect(items[0].getType("text/html")).rejects.toThrow();
  });

  it("uses the browser's ClipboardItem when the frame has one", async () => {
    class FakeClipboardItem {
      constructor(readonly data: Record<string, Blob>) {}
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    readClipboardItems.mockResolvedValue([{ "image/png": png }]);
    const [item] = await navigator.clipboard.read();
    expect(item).toBeInstanceOf(FakeClipboardItem);
    expect((item as unknown as FakeClipboardItem).data).toEqual({
      "image/png": png,
    });
  });

  it("passes on the shell's refusal", async () => {
    readClipboardItems.mockRejectedValue(new Error("Not allowed now"));
    await expect(navigator.clipboard.read()).rejects.toThrow("Not allowed now");
  });
});

describe("downloads in a frame", () => {
  it("saves a link that was never added to the page", () => {
    const file = new Blob(["log"], { type: "text/plain" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "app.log";
    link.click();
    URL.revokeObjectURL(url);
    expect(download).toHaveBeenCalledWith(file, "app.log");
  });

  it("keeps the file when the URL is revoked right after the click", () => {
    const file = new Blob(["{}"], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = "hosts.json";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    expect(download).toHaveBeenCalledWith(file, "hosts.json");
  });

  it("lets the shell download a link to the plugin's own route", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const link = document.createElement("a");
    link.href = `${API_ROOT}/download?path=%2Fvar%2Flog%2Fsyslog`;
    link.download = "syslog";
    link.click();
    expect(downloadUrl).toHaveBeenCalledWith(
      "/download?path=%2Fvar%2Flog%2Fsyslog",
      "syslog",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("opens a detached target=_blank link in the shell", () => {
    const link = document.createElement("a");
    link.href = "https://example.com/";
    link.target = "_blank";
    link.click();
    expect(openUrl).toHaveBeenCalledWith("https://example.com/");
  });
});
