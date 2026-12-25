import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readRustdeskDisplays,
  rustdeskVideoPlayer,
  supportedRustdeskCodecs,
} from "@/features/remote-desktop/rustdesk-video";
import { rustdeskPromptFor } from "@/features/remote-desktop/rustdesk-prompt";

type Chunk = { type: string; data: Uint8Array };

function installDecoder(supported: string[] = ["vp09.00.10.08"]) {
  const decoded: Chunk[] = [];
  const configs: unknown[] = [];
  const decoders: FakeDecoder[] = [];
  class FakeDecoder {
    state = "configured";
    decodeQueueSize = 0;
    static isConfigSupported = async ({ codec }: { codec: string }) => ({
      supported: supported.includes(codec),
    });
    constructor(readonly init: { error: () => void }) {
      decoders.push(this);
    }
    configure(config: unknown) {
      configs.push(config);
    }
    decode(chunk: Chunk) {
      decoded.push(chunk);
    }
    close() {
      this.state = "closed";
    }
  }
  class FakeChunk {
    type: string;
    data: Uint8Array;
    constructor(init: { type: string; data: Uint8Array }) {
      this.type = init.type;
      this.data = init.data;
    }
  }
  vi.stubGlobal("VideoDecoder", FakeDecoder);
  vi.stubGlobal("EncodedVideoChunk", FakeChunk);
  return { decoded, configs, decoders };
}

afterEach(() => vi.unstubAllGlobals());

function stream() {
  return {
    onblob: null as null | ((data: string) => void),
    onend: null as null | (() => void),
    sendAck: () => {},
  };
}

const layer = {
  getCanvas: () => document.createElement("canvas"),
  width: 0,
  height: 0,
};

const hooks = () => ({ onUnsupported: vi.fn(), onRefresh: vi.fn() });

const blob = (flags: number, bytes: number[]) =>
  Buffer.from([flags, ...bytes]).toString("base64");

describe("rustdeskVideoPlayer", () => {
  it("leaves other video types alone", () => {
    installDecoder();
    const s = stream();
    expect(
      rustdeskVideoPlayer(s as never, layer as never, "video/mp4", hooks()),
    ).toBeNull();
  });

  it("joins chunks and waits for a key frame", () => {
    const { decoded, configs } = installDecoder();
    const s = stream();
    const player = rustdeskVideoPlayer(
      s as never,
      layer as never,
      "video/x-termix-rustdesk;codec=vp9",
      hooks(),
    );
    expect(player).not.toBeNull();
    expect(configs[0]).toMatchObject({ codec: "vp09.00.10.08" });
    s.onblob!(blob(2, [9]));
    expect(decoded).toHaveLength(0);
    s.onblob!(blob(1, [1, 2]));
    s.onblob!(blob(3, [3]));
    s.onblob!(blob(2, [4]));
    expect(decoded.map((c) => c.type)).toEqual(["key", "delta"]);
    expect([...decoded[0].data]).toEqual([1, 2, 3]);
  });

  it("fits the picture to the layer, not to its larger canvas", () => {
    const { decoders } = installDecoder();
    const drawImage = vi.fn();
    const canvas = {
      width: 576,
      height: 1216,
      getContext: () => ({ drawImage }),
    };
    rustdeskVideoPlayer(
      stream() as never,
      { getCanvas: () => canvas, width: 540, height: 1200 } as never,
      "video/x-termix-rustdesk;codec=vp9",
      hooks(),
    );
    const { init } = decoders[0] as unknown as {
      init: { output: (frame: unknown) => void };
    };
    const frame = { close: vi.fn() };
    init.output(frame);
    expect(drawImage).toHaveBeenCalledWith(frame, 0, 0, 540, 1200);
    expect(frame.close).toHaveBeenCalled();
  });

  it("counts the frames that are not drawn yet", () => {
    const { decoders } = installDecoder();
    const s = stream();
    const canvas = document.createElement("canvas");
    canvas.width = 0;
    const player = rustdeskVideoPlayer(
      s as never,
      { ...layer, getCanvas: () => canvas } as never,
      "video/x-termix-rustdesk;codec=vp9",
      hooks(),
    )!;
    s.onblob!(blob(3, [1]));
    s.onblob!(blob(2, [2]));
    expect(player.waiting()).toBe(2);
    const { init } = decoders[0] as unknown as {
      init: { output: (frame: unknown) => void; error: () => void };
    };
    init.output({ displayWidth: 1, displayHeight: 1, close: () => {} });
    expect(player.waiting()).toBe(1);
    // A decoder that broke draws nothing more.
    init.error();
    expect(player.waiting()).toBe(0);
    player.close();
    expect(player.waiting()).toBe(0);
  });

  it("reports a browser with no WebCodecs", () => {
    const on = hooks();
    const s = stream();
    expect(
      rustdeskVideoPlayer(
        s as never,
        layer as never,
        "video/x-termix-rustdesk;codec=vp9",
        on,
      ),
    ).toBeNull();
    expect(on.onUnsupported).toHaveBeenCalledTimes(1);
  });

  const play = () => {
    const fake = installDecoder();
    const s = stream();
    const on = hooks();
    const player = rustdeskVideoPlayer(
      s as never,
      layer as never,
      "video/x-termix-rustdesk;codec=vp9",
      on,
    )!;
    return { ...fake, s, on, player };
  };

  it("skips to the next key frame when it falls behind", () => {
    const { decoded, decoders, s, on } = play();
    s.onblob!(blob(3, [1]));
    decoders[0].decodeQueueSize = 31;
    s.onblob!(blob(2, [2]));
    s.onblob!(blob(2, [3]));
    expect(on.onRefresh).toHaveBeenCalledTimes(1);
    decoders[0].decodeQueueSize = 0;
    s.onblob!(blob(2, [4]));
    s.onblob!(blob(3, [5]));
    expect(decoded.map((c) => c.data[0])).toEqual([1, 5]);
  });

  it("starts a new decoder after an error, and gives up after a few", () => {
    const { decoders, on } = play();
    for (let i = 0; i < 3; i++) decoders.at(-1)!.init.error();
    expect(decoders).toHaveLength(4);
    expect(on.onRefresh).toHaveBeenCalledTimes(3);
    expect(on.onUnsupported).not.toHaveBeenCalled();
    decoders.at(-1)!.init.error();
    expect(decoders).toHaveLength(4);
    expect(on.onUnsupported).toHaveBeenCalledTimes(1);
  });

  it("frees the decoder when the session or the stream ends", () => {
    const closed = play();
    closed.player.close();
    expect(closed.decoders[0].state).toBe("closed");
    closed.s.onblob!(blob(3, [1]));
    expect(closed.decoded).toHaveLength(0);
    const ended = play();
    ended.s.onend!();
    expect(ended.decoders[0].state).toBe("closed");
  });

  it("lists the codecs the browser decodes", async () => {
    installDecoder(["vp09.00.10.08", "vp8"]);
    expect(await supportedRustdeskCodecs()).toBe("vp9,vp8");
  });
});

describe("readRustdeskDisplays", () => {
  const read = (...chunks: string[]) => {
    const onDisplays = vi.fn();
    class Reader {
      ontext: ((text: string) => void) | null = null;
      onend: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => {
          for (const chunk of chunks) this.ontext?.(chunk);
          this.onend?.();
        });
      }
    }
    readRustdeskDisplays(stream() as never, Reader as never, onDisplays);
    return onDisplays;
  };

  it("reads the monitor list, whole or in parts", async () => {
    const seen = read('{"current":1,"li', 'st":[]}');
    await Promise.resolve();
    expect(seen).toHaveBeenCalledWith({ current: 1, list: [] });
  });

  it("ignores a bad list", async () => {
    const seen = read("{nope");
    await Promise.resolve();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("rustdeskPromptFor", () => {
  it("knows the engine's login errors", () => {
    expect(rustdeskPromptFor("rustdesk-password-wrong")).toEqual({
      kind: "password",
      wrong: true,
    });
    expect(rustdeskPromptFor("rustdesk-2fa-required")).toEqual({
      kind: "code",
      wrong: false,
    });
    expect(rustdeskPromptFor("Something else")).toBeNull();
    expect(rustdeskPromptFor("constructor")).toBeNull();
  });
});
