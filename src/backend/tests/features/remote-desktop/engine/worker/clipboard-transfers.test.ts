import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { wasmBytes } from "../wasm-bytes.js";
import type { FromWorker } from "../../../../../features/remote-desktop/engine/messages.js";
import { Parser } from "../../../../../features/remote-desktop/engine/protocol.js";
import type { ClipboardPeer } from "../../../../../features/remote-desktop/engine/worker/clipboard-transfers.js";
import { FIRST_WINDOW } from "../../../../../features/remote-desktop/engine/worker/outgoing.js";
import { EngineCore } from "../../../../../features/remote-desktop/engine/worker/core.js";
import type { RemoteHost } from "../../../../../features/remote-desktop/engine/worker/remote.js";
import {
  loadWasm,
  type Wasm,
} from "../../../../../features/remote-desktop/engine/worker/wasm.js";

let wasm: Wasm;
beforeAll(() => {
  wasm = loadWasm(new WebAssembly.Module(wasmBytes as BufferSource));
});
afterEach(() => vi.useRealTimers());

const PICTURE_LIMIT = 64 * 1024 * 1024;
const PNG = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.from("rest"),
]);
const settle = () => new Promise((resolve) => setImmediate(resolve));

function setup(
  settings: Record<string, string> = {},
  { page = true, readOnly = false } = {},
) {
  const posted: FromWorker[] = [];
  let host!: RemoteHost;
  const remote = Buffer.alloc(2_000_000, "remote file ");
  const peer = {
    wants: vi.fn(),
    setPicture: vi.fn(),
    setFiles: vi.fn(() => true),
    read: vi.fn(
      async (
        _index: number,
        offset: number,
        length: number,
      ): Promise<Buffer | null> => remote.subarray(offset, offset + length),
    ),
  } satisfies ClipboardPeer;
  const client = {
    start: vi.fn(),
    mouse: vi.fn(),
    key: vi.fn(),
    resize: vi.fn(),
    clipboard: vi.fn(),
    argument: vi.fn(),
    stop: vi.fn(),
    clipboardPeer: peer,
    maxMonitors: 4,
  };
  const core = new EngineCore({ post: (m) => posted.push(m) }, wasm, {
    rdp: (h) => {
      host = h;
      return client;
    },
  });
  core.handle({ t: "start", config: { protocol: "rdp", settings } });
  core.handle({ t: "join", user: "owner", owner: true, readOnly });
  core.handle({ t: "join", user: "guest", owner: false, readOnly: false });
  host.ready();

  const input = (user: string, opcode: string, ...args: string[]) =>
    core.handle({ t: "input", user, opcode, args });
  /** Everything a user got, parsed. */
  const got = (user: string, opcode?: string) => {
    const parser = new Parser();
    return posted
      .filter((m) => m.t === "out" && (m.to === user || !m.to))
      .flatMap((m) => parser.receive((m as { data: string }).data))
      .filter((i) => !opcode || i.opcode === opcode);
  };
  let stream = 50;
  const send = (
    user: string,
    kind: "argv" | "clipboard",
    type: string,
    data: Buffer | string,
  ) => {
    const index = String(++stream);
    if (kind === "argv") input(user, "argv", index, "text/plain", type);
    else input(user, "clipboard", index, type);
    const bytes = Buffer.from(data);
    for (let i = 0; i < bytes.length; i += 6048) {
      input(
        user,
        "blob",
        index,
        bytes.subarray(i, i + 6048).toString("base64"),
      );
    }
    input(user, "end", index);
    return index;
  };
  /** Takes everything a stream sends, like the page's reader. */
  const receive = async (user: string, index: string) => {
    let acked = 0;
    for (let round = 0; round < 5000; round++) {
      await settle();
      const blobs = got(user, "blob").filter((i) => i.args[0] === index);
      if (blobs.length === acked) break;
      for (; acked < blobs.length; acked++)
        input(user, "ack", index, "OK", "0");
    }
    return Buffer.concat(
      got(user, "blob")
        .filter((i) => i.args[0] === index)
        .map((i) => Buffer.from(i.args[1], "base64")),
    );
  };
  if (page) send("owner", "argv", "termix-page", "1");
  return { core, host, peer, client, input, send, got, receive, remote };
}

const FILES = [
  { path: "docs", directory: true },
  { path: "docs\\a.txt", size: 1_000_000, directory: false },
];

describe("what the owner's page is told", () => {
  it("is what the session can do, and only the owner hears it", () => {
    const { got } = setup();
    expect(JSON.parse(got("owner", "termix-session")[0].args[0])).toEqual({
      monitors: 4,
      clipboard: {
        pictureOut: true,
        filesOut: true,
        pictureIn: true,
        filesIn: true,
      },
    });
    expect(got("guest", "termix-session")).toEqual([]);
    expect(got("guest", "filesystem")).toEqual([]);
  });

  it("is nothing for an owner who can only look", () => {
    const { got } = setup({ "read-only": "true" }, { readOnly: true });
    expect(got("owner", "termix-session")).toEqual([]);
  });

  it("starts nothing for a page that doesn't answer", () => {
    const { host, peer, got } = setup({}, { page: false });
    host.transfers?.remotePicture(PNG);
    host.transfers?.remoteFiles(FILES, 1);
    expect(peer.wants).not.toHaveBeenCalled();
    expect(got("owner", "clipboard")).toEqual([]);
    expect(got("owner", "termix-clipboard-files")).toEqual([]);
  });
});

describe("copied in the session", () => {
  it("a picture goes to the owner and nobody else", async () => {
    const { host, peer, got, receive } = setup();
    expect(peer.wants).toHaveBeenCalledWith(true, true);
    host.transfers?.remotePicture(PNG);
    const [{ args }] = got("owner", "clipboard");
    expect(args[1]).toBe("image/png");
    expect((await receive("owner", args[0])).equals(PNG)).toBe(true);
    expect(got("owner", "end").at(-1)?.args).toEqual([args[0]]);
    expect(got("guest", "clipboard")).toEqual([]);
  });

  it("a picture over the limit is refused with the reason", () => {
    const { host, got } = setup();
    host.transfers?.remotePicture(Buffer.alloc(PICTURE_LIMIT + 1));
    expect(got("owner", "clipboard")).toEqual([]);
    expect(got("owner", "termix-clipboard-files")[0].args).toEqual([
      "",
      "[]",
      "picture",
    ]);
  });

  it("files are listed, and read in parts as the page takes them", async () => {
    const { host, peer, got, input, receive, remote } = setup();
    host.transfers?.remoteFiles(FILES, 7);
    const [{ args }] = got("owner", "termix-clipboard-files");
    expect(args[0]).toBe("1");
    expect(JSON.parse(args[1]).map((f: { path: string }) => f.path)).toEqual([
      "docs",
      "docs/a.txt",
    ]);
    expect(got("guest", "termix-clipboard-files")).toEqual([]);

    input("owner", "get", "2", "1/1");
    await settle();
    const [body] = got("owner", "body");
    expect(body.args).toEqual([
      "2",
      body.args[1],
      "application/octet-stream;size=1000000",
      "1/1",
    ]);
    // No more than a window goes out before the page takes some of it.
    await settle();
    expect(got("owner", "blob")).toHaveLength(FIRST_WINDOW);
    const data = await receive("owner", body.args[1]);
    expect(data.equals(remote.subarray(0, 1_000_000))).toBe(true);
    expect(peer.read.mock.calls[0]).toEqual([1, 0, 262144, 7]);
    expect(got("owner", "end").at(-1)?.args).toEqual([body.args[1]]);
  });

  it("a guest can't read them, or take part in the owner's stream", async () => {
    const { host, peer, got, input } = setup();
    host.transfers?.remoteFiles(FILES, 7);
    input("guest", "get", "2", "1/1");
    await settle();
    expect(peer.read).not.toHaveBeenCalled();
    expect(got("guest", "body")).toEqual([]);

    input("owner", "get", "2", "1/1");
    await settle();
    await settle();
    const index = got("owner", "body")[0].args[1];
    for (let i = 0; i < 128; i++) input("guest", "ack", index, "OK", "0");
    await settle();
    expect(got("owner", "blob")).toHaveLength(FIRST_WINDOW);
  });

  it("a wrong name, a folder and an old copy are empty", async () => {
    const { host, peer, got, input } = setup();
    host.transfers?.remoteFiles(FILES, 7);
    for (const name of ["1/0", "1/9", "2/1", "1/x", "../etc", "", "1/-1"]) {
      input("owner", "get", "2", name);
    }
    host.transfers?.remoteGone();
    input("owner", "get", "2", "1/1");
    await settle();
    expect(peer.read).not.toHaveBeenCalled();
    expect(got("owner", "end")).toHaveLength(8);
    expect(got("owner", "termix-clipboard-files").at(-1)?.args).toEqual([
      "",
      "[]",
      "",
    ]);
  });

  it("asks for a size the server didn't list, and stops on a failure", async () => {
    const { host, peer, got, input } = setup();
    host.transfers?.remoteFiles([{ path: "b" }], undefined);
    const size = Buffer.alloc(8);
    size.writeBigUInt64LE(20n);
    peer.read.mockResolvedValueOnce(size).mockResolvedValueOnce(null);
    input("owner", "get", "2", "1/0");
    await settle();
    await settle();
    expect(peer.read.mock.calls).toEqual([
      [0, 0, 0, undefined],
      [0, 0, 20, undefined],
    ]);
    expect(got("owner", "body")[0].args[2]).toMatch(/size=20$/);
    expect(got("owner", "blob")).toEqual([]);
    expect(got("owner", "end")).toHaveLength(1);
  });

  it("too many files are refused with the reason", () => {
    const { host, got } = setup();
    host.transfers?.remoteFiles(Array(501).fill({ path: "a", size: 1 }), 1);
    expect(got("owner", "termix-clipboard-files")[0].args).toEqual([
      "",
      "[]",
      "count",
    ]);
  });

  it("stops when the page cancels or the session ends", async () => {
    const { host, core, got, input } = setup();
    host.transfers?.remoteFiles(FILES, 7);
    input("owner", "get", "2", "1/1");
    await settle();
    await settle();
    const index = got("owner", "body")[0].args[1];
    input("owner", "ack", index, "Closed", "515");
    input("owner", "ack", index, "OK", "0");
    await settle();
    expect(got("owner", "blob")).toHaveLength(FIRST_WINDOW);
    core.handle({ t: "stop" });
    host.transfers?.remotePicture(PNG);
    expect(got("owner", "clipboard")).toEqual([]);
  });

  it.each([
    [{ "disable-copy": "true" }, false, false],
    [{ "disable-download": "true" }, true, false],
  ])("obeys %o", async (settings, pictures, files) => {
    const { host, peer, got, input } = setup(settings);
    expect(peer.wants).toHaveBeenCalledWith(pictures, files);
    // Even when the client passes on what it was told not to fetch.
    host.transfers?.remotePicture(PNG);
    host.transfers?.remoteFiles(FILES, 1);
    input("owner", "get", "2", "1/1");
    await settle();
    expect(got("owner", "clipboard")).toHaveLength(pictures ? 1 : 0);
    expect(got("owner", "termix-clipboard-files")).toEqual([]);
    expect(got("owner", "body")).toEqual([]);
    expect(peer.read).not.toHaveBeenCalled();
  });
});

describe("copied here", () => {
  const OFFER = JSON.stringify({
    id: "o1",
    files: [{ path: "a.txt", size: 10_000, modified: 5, directory: false }],
  });

  it("a picture is handed on, whatever its size up to the limit", () => {
    const { peer, client, send } = setup();
    const big = Buffer.concat([PNG, Buffer.alloc(600_000, 7)]);
    send("owner", "clipboard", "image/png", big);
    expect(peer.setPicture).toHaveBeenCalledTimes(1);
    expect((peer.setPicture.mock.calls[0][0] as Buffer).equals(big)).toBe(true);
    // Something else that only says it is a picture isn't.
    send("owner", "clipboard", "image/png", "<svg>");
    expect(peer.setPicture).toHaveBeenCalledTimes(1);
    expect(client.clipboard).not.toHaveBeenCalled();
  });

  it("a guest can't hand over pictures or files", () => {
    const { peer, got, send } = setup();
    const index = send("guest", "clipboard", "image/png", PNG);
    send("guest", "argv", "termix-clipboard-offer", OFFER);
    send("guest", "argv", "termix-monitors", "[]");
    expect(peer.setPicture).not.toHaveBeenCalled();
    expect(peer.setFiles).not.toHaveBeenCalled();
    expect(got("guest", "ack").find((i) => i.args[0] === index)?.args[2]).toBe(
      "771",
    );
  });

  it("files are offered, and read from the page when the server asks", async () => {
    const { host, peer, got, send } = setup();
    send("owner", "argv", "termix-clipboard-offer", OFFER);
    expect(got("owner", "termix-clipboard-offered")[0].args).toEqual([
      "o1",
      "",
    ]);
    const offer = (peer.setFiles.mock.calls as unknown[][])[0][0] as never;
    const reading = host.transfers!.readLocal(offer, 0, 9000, 5000);
    const [{ args }] = got("owner", "termix-clipboard-read");
    // Never past the end of the file.
    expect(args.slice(1)).toEqual(["o1", "0", "9000", "1000"]);
    expect(got("guest", "termix-clipboard-read")).toEqual([]);

    const data = Buffer.alloc(1000, 3);
    send("guest", "argv", `termix-clipboard-data:${args[0]}`, data);
    send("owner", "argv", `termix-clipboard-data:${args[0]}`, data);
    expect((await reading)?.equals(data)).toBe(true);
    // A second answer has nothing to go to.
    send("owner", "argv", `termix-clipboard-data:${args[0]}`, data);
    expect(await host.transfers!.readLocal(offer, 0, 10_000, 5)).toHaveLength(
      0,
    );
    expect(await host.transfers!.readLocal(offer, 4, 0, 5)).toBeNull();
  });

  it("a short answer or none at all fails the read", async () => {
    vi.useFakeTimers();
    const { host, peer, got, send } = setup();
    send("owner", "argv", "termix-clipboard-offer", OFFER);
    const offer = (peer.setFiles.mock.calls as unknown[][])[0][0] as never;
    const short = host.transfers!.readLocal(offer, 0, 0, 100);
    const id = got("owner", "termix-clipboard-read")[0].args[0];
    send("owner", "argv", `termix-clipboard-data:${id}`, "abc");
    expect(await short).toBeNull();
    const silent = host.transfers!.readLocal(offer, 0, 0, 100);
    vi.advanceTimersByTime(30_000);
    expect(await silent).toBeNull();
  });

  it("says why an offer was refused", () => {
    const { peer, got, send } = setup();
    const offer = (files: unknown) =>
      send(
        "owner",
        "argv",
        "termix-clipboard-offer",
        JSON.stringify({ id: "o", files }),
      );
    offer([]);
    offer(Array(501).fill({ path: "a", size: 1 }));
    offer([{ path: "a", size: 5 * 1024 ** 3 }]);
    send("owner", "argv", "termix-clipboard-offer", "{");
    peer.setFiles.mockReturnValueOnce(false);
    offer([{ path: "a", size: 1 }]);
    expect(
      got("owner", "termix-clipboard-offered").map((i) => i.args[1]),
    ).toEqual(["empty", "count", "size", "empty", "server"]);
  });

  it.each([
    [{ "disable-paste": "true" }, false],
    [{ "disable-upload": "true" }, true],
    [{ "read-only": "true" }, false],
  ])("obeys %o", async (settings, pictures) => {
    const { host, peer, got, send } = setup(settings);
    send("owner", "clipboard", "image/png", PNG);
    send("owner", "argv", "termix-clipboard-offer", OFFER);
    expect(peer.setPicture).toHaveBeenCalledTimes(pictures ? 1 : 0);
    expect(peer.setFiles).not.toHaveBeenCalled();
    expect(got("owner", "termix-clipboard-offered")[0].args[1]).toBe(
      "disabled",
    );
    const offer = { id: "x", files: [{ index: 0, path: "a", size: 5 }] };
    expect(await host.transfers!.readLocal(offer as never, 0, 0, 5)).toBeNull();
    expect(got("owner", "termix-clipboard-read")).toEqual([]);
  });
});
