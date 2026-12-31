import { beforeEach, describe, expect, it, vi } from "vitest";
import { AxiosError } from "axios";

const http = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const desktop = vi.hoisted(() => ({
  bridge: undefined as undefined | { downloadUrl: (url: string) => unknown },
}));
vi.mock("@/api/client", async (original) => ({
  ...(await original<object>()),
  authApi: http,
  getBackendUrl: (path: string) => `https://termix.test${path}`,
}));
vi.mock("@/lib/desktop-bridge", () => ({
  desktopBridge: () => desktop.bridge,
}));

import {
  deleteServerBackup,
  downloadServerBackup,
  getRestoreState,
  getServerBackups,
  sendRestorePart,
  startRestoreUpload,
  startServerBackup,
  startServerRestore,
} from "@/api/server-backup-api";

beforeEach(() => {
  vi.clearAllMocks();
  desktop.bridge = undefined;
});

describe("server backup api", () => {
  it("asks the right addresses", async () => {
    for (const call of Object.values(http))
      call.mockResolvedValue({ data: "x" });
    await getServerBackups();
    await getRestoreState();
    await deleteServerBackup("a b");
    await startRestoreUpload(5);
    await startServerRestore({ id: "u", passphrase: "p" });
    await startServerBackup({
      passphrase: "p",
      recordings: false,
      outsideKeys: false,
    });
    expect(http.get.mock.calls.map((call) => call[0])).toEqual([
      "/server-backup",
      "/server-backup/restore",
    ]);
    expect(http.delete).toHaveBeenCalledWith("/server-backup/a%20b");
    expect(http.post.mock.calls.map((call) => call[0])).toEqual([
      "/server-backup/restore/upload",
      "/server-backup/restore",
      "/server-backup",
    ]);
  });

  it("sends a part and says how far it is", async () => {
    http.put.mockImplementation(async (_url, _part, options) => {
      options.onUploadProgress({ loaded: 3 });
      return { data: { received: 7 } };
    });
    const onSent = vi.fn();
    await expect(
      sendRestorePart("u", 4, new Blob(["abc"]), { onSent }),
    ).resolves.toEqual({ received: 7 });
    expect(http.put.mock.calls[0][0]).toBe(
      "/server-backup/restore/upload/u?offset=4",
    );
    expect(onSent).toHaveBeenCalledWith(3);
  });

  it("keeps the server's code", async () => {
    http.post.mockRejectedValue(
      new AxiosError("no", "ERR", undefined, undefined, {
        status: 409,
        data: { error: "Running", code: "busy" },
      } as never),
    );
    await expect(startRestoreUpload(1)).rejects.toMatchObject({
      status: 409,
      code: "busy",
      message: "Running",
    });
    http.post.mockRejectedValue(new Error("odd"));
    await expect(startRestoreUpload(1)).rejects.toThrow("odd");
  });

  it("downloads with a ticket, in the browser or the desktop app", async () => {
    http.post.mockResolvedValue({ data: { ticket: "t/1" } });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        expect(this.href).toBe(
          "https://termix.test/server-backup/download?ticket=t%2F1",
        );
        expect(this.download).toBe("a.tmxbackup");
      });
    await downloadServerBackup("a.tmxbackup");
    expect(click).toHaveBeenCalledOnce();
    const downloadUrl = vi.fn(async () => true);
    desktop.bridge = { downloadUrl };
    await downloadServerBackup("a.tmxbackup");
    expect(click).toHaveBeenCalledOnce();
    downloadUrl.mockResolvedValue(false);
    await expect(downloadServerBackup("a.tmxbackup")).rejects.toThrow();
  });
});
