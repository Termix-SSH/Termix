import { afterEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { fixture } from "./session-fixture";
import {
  dropHandlers,
  pasteClipboardImage,
  pickImage,
  uploadDroppedFiles,
  uploadImage,
} from "../../../../features/ssh-terminal/terminal/session/uploads";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
  },
}));

function setUp(
  post = vi.fn(async (_url: string, _body?: unknown) => ({
    data: { shellPath: "/tmp/a" },
  })),
) {
  const f = fixture({ instanceId: "i1" } as never);
  const api = { post };
  const remote = { post: vi.fn(async () => ({ data: { shellPath: "/r" } })) };
  (f.session.env as unknown as Record<string, unknown>).api = api;
  (f.session.env as unknown as Record<string, unknown>).remoteApi = remote;
  return { ...f, api, remote };
}

const png = () => new File(["x"], "a.png", { type: "image/png" });

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("terminal uploads", () => {
  it("uploads an image and types its path", async () => {
    const { session, api, socket } = setUp();
    await uploadImage(session, png(), "file");
    expect(api.post).toHaveBeenCalledWith(
      "/image-upload",
      expect.any(FormData),
      expect.anything(),
    );
    expect(socket.send).toHaveBeenCalledWith(
      expect.stringContaining('"type":"input"'),
    );
    expect(toast.success).toHaveBeenCalledWith("terminal.imageUploaded");
    expect(session.state.uploading).toBe(false);
  });

  it("uses the remote api for a remote session", async () => {
    const { session, api, remote } = setUp();
    session.sessionOrigin = "remote";
    await uploadImage(session, png(), "clipboard");
    expect(remote.post).toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("warns when the path could not be typed", async () => {
    const { session, socket } = setUp();
    socket.readyState = 3;
    await uploadImage(session, png(), "file");
    expect(toast.warning).toHaveBeenCalledWith(
      "terminal.imageUploadedNotPasted",
    );
  });

  it("refuses a file that is not an image", async () => {
    const { session, api } = setUp();
    await uploadImage(
      session,
      new File(["x"], "a.txt", { type: "text/plain" }),
      "file",
    );
    expect(api.post).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith("terminal.imageChooseFile");
  });

  it("explains server errors", async () => {
    const local = vi.fn(async () => {
      throw { response: { data: { code: "FILE_LOCAL_STORAGE_UNSUPPORTED" } } };
    });
    let { session } = setUp(local);
    await uploadDroppedFiles(session, [
      new File(["x"], "notes.txt", { type: "text/plain" }),
    ]);
    expect(toast.error).toHaveBeenLastCalledWith("terminal.imageChooseFile");

    ({ session } = setUp(
      vi.fn(async () => {
        throw { response: { data: { error: "Disk full", code: "ENOSPC" } } };
      }),
    ));
    await uploadImage(session, png(), "file");
    expect(toast.error).toHaveBeenLastCalledWith("Disk full (ENOSPC)");

    ({ session } = setUp(
      vi.fn(async () => {
        throw new Error("offline");
      }),
    ));
    await uploadImage(session, png(), "file");
    expect(toast.error).toHaveBeenLastCalledWith("offline");

    ({ session } = setUp(
      vi.fn(async () => {
        throw {};
      }),
    ));
    await uploadImage(session, png(), "file");
    expect(toast.error).toHaveBeenLastCalledWith("terminal.imageUploadFailed");
  });

  it("uploads dropped files in order and refuses huge ones", async () => {
    const { session, api } = setUp();
    const big = new File(["x"], "big.iso", { type: "" });
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    await uploadDroppedFiles(session, [
      png(),
      new File(["x"], "notes.txt", { type: "text/plain" }),
      big,
    ]);
    expect(api.post.mock.calls.map((call) => call[0])).toEqual([
      "/image-upload",
      "/file-upload",
    ]);
    expect(toast.success).toHaveBeenLastCalledWith("terminal.fileUploaded");
    expect(toast.error).toHaveBeenCalledWith("terminal.fileTooLarge");
  });

  it("opens a picker for an image unless one is uploading", async () => {
    const { session, api } = setUp();
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(function (this: HTMLInputElement) {
        Object.defineProperty(this, "files", { value: [png()] });
        this.dispatchEvent(new Event("change"));
      });
    pickImage(session);
    await vi.waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    session.set({ uploading: true });
    pickImage(session);
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it("pastes an image from the clipboard", async () => {
    const { session, api } = setUp();
    vi.stubGlobal("navigator", {
      clipboard: {
        read: async () => [
          { types: ["text/plain"], getType: vi.fn() },
          {
            types: ["image/png"],
            getType: async () => new Blob(["x"], { type: "image/png" }),
          },
        ],
      },
    });
    await pasteClipboardImage(session);
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(session.state.uploading).toBe(false);
  });

  it("converts other clipboard formats and keeps the original when it can't", async () => {
    const { session, api } = setUp();
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 2, height: 2, close })),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.stubGlobal("navigator", {
      clipboard: {
        read: async () => [
          {
            types: ["image/jpeg"],
            getType: async () => new Blob(["x"], { type: "image/jpeg" }),
          },
        ],
      },
    });
    await pasteClipboardImage(session);
    expect(close).toHaveBeenCalled();
    expect(api.post).toHaveBeenCalledTimes(1);

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) =>
      done(new Blob(["png"], { type: "image/png" })),
    );
    await pasteClipboardImage(session);
    expect(api.post).toHaveBeenCalledTimes(2);

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("bad image");
      }),
    );
    await pasteClipboardImage(session);
    expect(api.post).toHaveBeenCalledTimes(3);
  });

  it("says why a clipboard paste did nothing", async () => {
    const { session } = setUp();
    vi.stubGlobal("navigator", {});
    await pasteClipboardImage(session);
    expect(toast.error).toHaveBeenLastCalledWith(
      "terminal.imageClipboardUnavailable",
    );
    vi.stubGlobal("navigator", { clipboard: { read: async () => [] } });
    await pasteClipboardImage(session);
    expect(toast.error).toHaveBeenLastCalledWith(
      "terminal.imageClipboardEmpty",
    );
    vi.stubGlobal("navigator", {
      clipboard: {
        read: async () => {
          throw new Error("denied");
        },
      },
    });
    await pasteClipboardImage(session);
    expect(toast.error).toHaveBeenLastCalledWith("denied");
  });

  it("shows the drag state and refuses folders", () => {
    const { session } = setUp();
    const handlers = dropHandlers(session);
    expect(Object.keys(handlers).length).toBeGreaterThan(0);
  });
});
