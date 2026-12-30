import type Guacamole from "guacamole-common-js";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import {
  readSessionOptions,
  SessionClipboard,
  type CopiedFiles,
} from "@/features/remote-desktop/session-clipboard";

const ALLOWED = {
  pictureOut: true,
  filesOut: true,
  pictureIn: true,
  filesIn: true,
};
const base64 = (text: string) => btoa(text);

/** An outgoing stream that keeps what was written to it. */
function outgoing(name: string) {
  const parts: string[] = [];
  return {
    name,
    ended: false,
    text: () => parts.map((part) => atob(part)).join(""),
    sendBlob: (data: string) => parts.push(data),
    sendEnd() {
      this.ended = true;
    },
  };
}
/** A stream from the session, fed by the test. */
function incoming() {
  return {
    onblob: null as ((data: string) => void) | null,
    onend: null as (() => void) | null,
    sendAck: vi.fn(),
  };
}

let sent: ReturnType<typeof outgoing>[];
let events: {
  onFiles: Mock<(copied: CopiedFiles | null) => void>;
  onRefused: Mock<(reason: string) => void>;
  onPicture: Mock<(png: Blob) => void>;
};
let clipboard: SessionClipboard;

beforeEach(() => {
  vi.useFakeTimers();
  sent = [];
  const open = (name: string) => {
    const stream = outgoing(name);
    sent.push(stream);
    return stream;
  };
  events = { onFiles: vi.fn(), onRefused: vi.fn(), onPicture: vi.fn() };
  clipboard = new SessionClipboard(
    {
      createClipboardStream: (type: string) => open(type),
      createArgumentValueStream: (_type: string, name: string) => open(name),
    } as unknown as Guacamole.Client,
    ALLOWED,
    events,
  );
});
afterEach(() => vi.useRealTimers());

describe("what the session can do", () => {
  it("is read from its message, and a broken one is nothing", () => {
    expect(readSessionOptions('{"monitors":4,"clipboard":null}')).toEqual({
      monitors: 4,
      clipboard: null,
    });
    expect(readSessionOptions("{}")).toEqual({ monitors: 1, clipboard: null });
    expect(readSessionOptions("no")).toBeNull();
  });
});

describe("files copied in the session", () => {
  const files = [
    { path: "a.txt", size: 5, modified: 0, directory: false },
    { path: "b.txt", size: null, modified: 0, directory: false },
  ];
  const copied: CopiedFiles = { id: "3", files };

  it("are shown, and gone when something else was copied", () => {
    expect(
      clipboard.instruction("termix-clipboard-files", [
        "3",
        JSON.stringify(files),
        "",
      ]),
    ).toBe(true);
    expect(events.onFiles).toHaveBeenLastCalledWith(copied);
    clipboard.instruction("termix-clipboard-files", ["", "[]", ""]);
    expect(events.onFiles).toHaveBeenLastCalledWith(null);
    clipboard.instruction("termix-clipboard-files", ["", "[]", "count"]);
    expect(events.onRefused).toHaveBeenCalledWith("count");
    expect(clipboard.instruction("sync", [])).toBe(false);
  });

  const read = (signal = new AbortController().signal, onBytes = vi.fn()) => {
    const stream = incoming();
    const requestInputStream = vi.fn(
      (_name: string, done: (from: unknown, type: string) => void) =>
        done(stream, "application/octet-stream;size=5"),
    );
    expect(
      clipboard.filesystem({ requestInputStream } as never, "termix:clipboard"),
    ).toBe(true);
    const result = clipboard.read(copied, 0, onBytes, signal);
    return { stream, result, onBytes, requestInputStream };
  };

  it("are read as they come, every part acknowledged", async () => {
    const { stream, result, onBytes, requestInputStream } = read();
    expect(requestInputStream.mock.calls[0][0]).toBe("3/0");
    stream.onblob!(base64("he"));
    stream.onblob!(base64("llo"));
    stream.onend!();
    expect(await (await result).text()).toBe("hello");
    expect(stream.sendAck).toHaveBeenCalledTimes(2);
    expect(onBytes.mock.calls).toEqual([[2], [3]]);
  });

  it("fail when they end early, stop coming or are stopped", async () => {
    const early = read();
    early.stream.onblob!(base64("he"));
    early.stream.onend!();
    await expect(early.result).rejects.toThrow("early");

    const silent = read();
    vi.advanceTimersByTime(60_000);
    await expect(silent.result).rejects.toThrow("No answer");

    const stop = new AbortController();
    const stopped = read(stop.signal);
    stop.abort();
    await expect(stopped.result).rejects.toThrow("Stopped");
    // The engine stops sending on an ack that isn't a success.
    expect(stopped.stream.sendAck).toHaveBeenCalledWith("Stopped", 0x0206);
  });

  it("stop while the session has not answered yet", async () => {
    clipboard.filesystem(
      { requestInputStream: vi.fn() } as never,
      "termix:clipboard",
    );
    const stop = new AbortController();
    const stopped = clipboard.read(copied, 0, vi.fn(), stop.signal);
    stop.abort();
    await expect(stopped).rejects.toThrow("Stopped");

    const open = clipboard.read(
      copied,
      0,
      vi.fn(),
      new AbortController().signal,
    );
    clipboard.close();
    await expect(open).rejects.toThrow("Stopped");
  });

  it("stop when the session closes part way", async () => {
    const { stream, result } = read();
    stream.onblob!(base64("he"));
    clipboard.close();
    await expect(result).rejects.toThrow("Stopped");
  });

  it("can't be read from another object or a closed session", async () => {
    expect(clipboard.filesystem({} as never, "Shared Drive")).toBe(false);
    read().result.catch(() => {});
    clipboard.close();
    await expect(
      clipboard.read(copied, 0, vi.fn(), new AbortController().signal),
    ).rejects.toThrow("closed");
    expect(events.onFiles).toHaveBeenLastCalledWith(null);
  });
});

describe("pictures", () => {
  it("from the session are handed on as PNG", async () => {
    const stream = incoming();
    expect(clipboard.picture(stream as never, "text/plain")).toBe(false);
    expect(clipboard.picture(stream as never, "image/png")).toBe(true);
    stream.onblob!(base64("png"));
    stream.onend!();
    await vi.waitFor(() => expect(events.onPicture).toHaveBeenCalledOnce());
    const [png] = events.onPicture.mock.calls[0];
    expect(png.type).toBe("image/png");
    expect(await png.text()).toBe("png");
  });

  it("from here are sent, unless they are too large", async () => {
    expect(await clipboard.sendPicture(new Blob(["png"]))).toBe(true);
    expect(sent[0]).toMatchObject({ name: "image/png", ended: true });
    expect(sent[0].text()).toBe("png");
    const large = { size: 33 * 1024 * 1024 } as Blob;
    expect(await clipboard.sendPicture(large)).toBe(false);
    expect(sent).toHaveLength(1);
  });
});

describe("files from here", () => {
  const file = new File(["0123456789"], "a.txt", { lastModified: 7 });

  it("are offered by name, and read in ranges when asked", async () => {
    const result = clipboard.offer([
      { path: "top", file: null },
      { path: "top/a.txt", file },
    ]);
    expect(sent[0]).toMatchObject({
      name: "termix-clipboard-offer",
      ended: true,
    });
    const offer = JSON.parse(sent[0].text());
    expect(offer).toEqual({
      id: "offer-1",
      files: [
        { path: "top", size: 0, modified: 0, directory: true },
        { path: "top/a.txt", size: 10, modified: 7, directory: false },
      ],
    });
    clipboard.instruction("termix-clipboard-offered", [offer.id, ""]);
    expect(await result).toBe("");

    const ask = (...args: string[]) =>
      clipboard.instruction("termix-clipboard-read", args);
    ask("r1", offer.id, "1", "2", "3");
    await vi.waitFor(() => expect(sent[1]?.ended).toBe(true));
    expect(sent[1].name).toBe("termix-clipboard-data:r1");
    expect(sent[1].text()).toBe("234");
    // A folder, or an offer nobody made, has no bytes.
    ask("r2", offer.id, "0", "0", "3");
    ask("r3", "offer-9", "0", "0", "3");
    await vi.waitFor(() => expect(sent[3]?.ended).toBe(true));
    expect([sent[2].text(), sent[3].text()]).toEqual(["", ""]);
  });

  it("say why they were refused, or that nobody answered", async () => {
    const refused = clipboard.offer([{ path: "a", file }]);
    clipboard.instruction("termix-clipboard-offered", ["offer-1", "size"]);
    expect(await refused).toBe("size");
    const silent = clipboard.offer([{ path: "a", file }]);
    vi.advanceTimersByTime(5000);
    expect(await silent).toBe("timeout");
    const ended = clipboard.offer([{ path: "a", file }]);
    clipboard.close();
    expect(await ended).toBe("timeout");
  });

  it("are forgotten once a few newer ones were offered", async () => {
    for (let index = 0; index < 5; index += 1) {
      void clipboard.offer([{ path: "a", file }]);
    }
    clipboard.instruction("termix-clipboard-read", [
      "r",
      "offer-1",
      "0",
      "0",
      "3",
    ]);
    await vi.waitFor(() => expect(sent[5]?.ended).toBe(true));
    expect(sent[5].text()).toBe("");
  });
});
