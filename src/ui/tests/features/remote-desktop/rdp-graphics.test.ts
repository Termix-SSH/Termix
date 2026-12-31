import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { batch, u16, u32, wire } from "./rdp-graphics-wire";

vi.mock("@/features/remote-desktop/rdp-graphics-colors", async (original) => ({
  ...(await original<object>()),
  ColorPainter: class {
    canvas = "painted";
    state = () => ({});
    free = () => {};
    close = () => {};
    paint = (...args: unknown[]) => void painted.push(args[1] as string);
  },
}));

const painted: string[] = [];
const MIMETYPE = "video/x-termix-rdp-graphics;mode=";
const KEY = [0, 0, 1, 0x67, 0x64, 0, 0x28, 0, 0, 1, 0x65, 1];
const DELTA = [0, 0, 1, 0x41, 1];

let format: string | null = "I420";
let auto = true;
const decoders: FakeDecoder[] = [];
const contexts: { drawImage: ReturnType<typeof vi.fn> }[] = [];

class FakeDecoder {
  static supported: (acceleration: string) => boolean = () => true;
  static isConfigSupported = async (c: { hardwareAcceleration: string }) => ({
    supported: FakeDecoder.supported(c.hardwareAcceleration),
  });
  state = "configured";
  config: Record<string, unknown> = {};
  chunks: { type: string; timestamp: number }[] = [];
  constructor(
    readonly init: {
      output(frame: unknown): void;
      error(error: Error): void;
    },
  ) {
    decoders.push(this);
  }
  configure(config: Record<string, unknown>) {
    this.config = config;
  }
  decode(chunk: { type: string; timestamp: number }) {
    this.chunks.push(chunk);
    if (auto) this.give(chunk.timestamp);
  }
  give(timestamp: number) {
    this.init.output({
      timestamp,
      format,
      codedWidth: 64,
      codedHeight: 32,
      allocationSize: () => 16,
      copyTo: async () => [],
      close: vi.fn(),
    });
  }
  flush = async () => {};
  close() {
    this.state = "closed";
  }
}

beforeEach(() => {
  vi.resetModules();
  painted.length = decoders.length = contexts.length = 0;
  format = "I420";
  auto = true;
  FakeDecoder.supported = () => true;
  vi.stubGlobal("VideoDecoder", FakeDecoder);
  vi.stubGlobal(
    "EncodedVideoChunk",
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    },
  );
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async (source: Blob | HTMLCanvasElement) => ({
      source,
      width: 4,
      height: 4,
      close: vi.fn(),
    })),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(((
    kind: string,
  ) => {
    if (kind !== "2d") return { getExtension: () => null };
    const context = {
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
    };
    contexts.push(context);
    return context;
  }) as never);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function play(mode = "auto", health = { failures: [] as number[] }) {
  const { rdpGraphicsPlayer } =
    await import("@/features/remote-desktop/rdp-graphics");
  const acks: [string, number][] = [];
  const screen = { drawImage: vi.fn(), save: vi.fn(), restore: vi.fn() };
  const layer = {
    resize: vi.fn(),
    getCanvas: () => ({ getContext: () => screen }),
  };
  const stream = {
    onblob: (_: string) => {},
    onend: () => {},
    sendAck: (message: string, status: number) => acks.push([message, status]),
  };
  const onDrawn = vi.fn();
  const player = rdpGraphicsPlayer(
    stream as never,
    layer as never,
    mode.includes("/") ? mode : MIMETYPE + mode,
    health,
    onDrawn,
  );
  const send = async (...commands: number[][]) => {
    const bytes = Buffer.from(batch(commands.flat()));
    stream.onblob(bytes.toString("base64"));
    await new Promise((r) => setTimeout(r, 5));
  };
  return { player, acks, screen, layer, stream, onDrawn, send, health };
}

const start = [wire.reset(64, 32), wire.create(1, 64, 32), wire.map(1, 0, 0)];
const picture = (view = 0, data = KEY) =>
  wire.video(1, view, [[0, 0, 64, 32]], data);

describe("rdpGraphicsPlayer", () => {
  it("leaves other videos alone", async () => {
    expect((await play("video/x-termix-rustdesk")).player).toBeNull();
  });

  it("draws a frame and says so", async () => {
    const { acks, layer, screen, onDrawn, send } = await play();
    await send(...start, picture(), wire.end(3));
    expect(layer.resize).toHaveBeenCalledWith(64, 32);
    expect(decoders[0].config).toMatchObject({
      codec: "avc1.640028",
      optimizeForLatency: true,
      colorSpace: { matrix: "bt709", fullRange: true },
    });
    expect(painted).toEqual(["main"]);
    expect(screen.drawImage).toHaveBeenCalledOnce();
    expect(onDrawn).toHaveBeenCalledOnce();
    expect(acks).toEqual([["3", 0]]);
    // Nothing changed, so nothing is drawn, but the server hears about it.
    await send(wire.end(4));
    expect(screen.drawImage).toHaveBeenCalledOnce();
    expect(acks.at(-1)).toEqual(["4", 0]);
  });

  it("adds the rest of the colours of a 4:4:4 picture", async () => {
    const { send } = await play();
    await send(...start, picture(), picture(2, DELTA), wire.end(1));
    expect(painted).toEqual(["main", "chroma2"]);
    expect(decoders[0].chunks.map((c) => c.type)).toEqual(["key", "delta"]);
  });

  it("draws finished pictures as they are, like Firefox gives them", async () => {
    format = "BGRX";
    const { acks, send } = await play();
    await send(...start, picture(), wire.end(1));
    expect(painted).toEqual([]);
    expect(contexts[0].drawImage).toHaveBeenCalledOnce();
    expect(acks).toEqual([["1", 0]]);
    await send(picture(1, DELTA), wire.end(2));
    expect(acks.at(-1)).toEqual(["plain", 0x0200]);
  });

  it("draws images, fills, copies and cached tiles in order", async () => {
    const { acks, send } = await play();
    const area = [0, 0, 4, 4].flatMap(u16);
    const at = [...u32(1), ...u16(8), ...u16(8)];
    await send(
      ...start,
      wire.image(1, 0, 0, [0xff, 0xd8]),
      wire.image(1, 0, 0, [0x89, 0x50]),
      [5, ...u16(1), 1, 2, 3, ...u32(1), ...area],
      [6, ...u16(1), ...u16(1), ...area, ...at],
      [7, ...u16(1), ...u16(2), ...area],
      [8, ...u16(2), ...u16(1), ...at],
      [9, ...u16(2)],
      [3, ...u16(1)],
      wire.end(1),
    );
    const types = vi
      .mocked(createImageBitmap)
      .mock.calls.map(([source]) => (source as Blob).type);
    expect(types).toEqual(["image/jpeg", "image/png", undefined]);
    // Two images, one copy and one tile.
    expect(contexts[0].drawImage).toHaveBeenCalledTimes(4);
    expect(acks).toEqual([["1", 0]]);
  });

  it("asks for a new start when a picture breaks, then for plain ones", async () => {
    const health = { failures: [] as number[] };
    for (const asked of ["restart", "restart", "plain"]) {
      const { acks, send } = await play("always", health);
      // A picture without settings before it.
      await send(...start, picture(0, DELTA), wire.end(1));
      expect(acks).toEqual([[asked, 0x0200]]);
      await send(wire.end(2));
      expect(acks).toHaveLength(1);
    }
  });

  it("forgets old failures", async () => {
    const health = { failures: [1, 2, 3] };
    const { acks, send } = await play("always", health);
    await send([99]);
    expect(acks).toEqual([["restart", 0x0200]]);
    expect(health.failures).toHaveLength(1);
  });

  it.each([
    ["auto", "plain"],
    ["always", undefined],
  ])("with %s a slow browser asks for %s", async (mode, asked) => {
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 200));
    const { acks, send } = await play(mode);
    await send(...start);
    for (let i = 0; i < 65; i++) await send(wire.end(i));
    const failed = acks.find(([, status]) => status !== 0);
    expect(failed?.[0]).toBe(asked);
  });

  it("lets go of everything when it is closed", async () => {
    const { player, stream, send, acks } = await play();
    await send(...start, picture(), wire.end(1));
    stream.onend();
    player!.close();
    await new Promise((r) => setTimeout(r, 1));
    expect(decoders[0].state).toBe("closed");
    await send(wire.end(2));
    expect(acks).toHaveLength(1);
  });
});

describe("PictureDecoder", () => {
  const load = () => import("@/features/remote-desktop/rdp-graphics-decoder");

  it("gives up on a decoder that keeps a picture", async () => {
    auto = false;
    const { PictureDecoder } = await load();
    vi.useFakeTimers();
    const wait = new PictureDecoder().decode(new Uint8Array(KEY))();
    const failed = expect(wait).rejects.toThrow("holds pictures back");
    vi.advanceTimersByTime(3000);
    await failed;
  });

  it("closes the pictures nobody drew", async () => {
    const { PictureDecoder } = await load();
    const given: { close: ReturnType<typeof vi.fn> }[] = [];
    auto = false;
    const decoder = new PictureDecoder();
    decoder.decode(new Uint8Array(KEY));
    const drawn = decoder.decode(new Uint8Array(DELTA));
    for (const { timestamp } of decoders[0].chunks) {
      const frame = { timestamp, close: vi.fn() };
      given.push(frame);
      decoders[0].init.output(frame);
    }
    await drawn();
    decoder.close();
    expect(given[0].close).toHaveBeenCalledOnce();
    expect(given[1].close).not.toHaveBeenCalled();
  });

  it("opens a new one when the settings change and passes errors on", async () => {
    const { PictureDecoder } = await load();
    const decoder = new PictureDecoder();
    const first = decoder.decode(new Uint8Array(KEY));
    const other = [...KEY];
    other[4] = 0x42;
    decoder.decode(new Uint8Array(other));
    expect(decoders.map((d) => d.config.codec)).toEqual([
      "avc1.640028",
      "avc1.420028",
    ]);
    await first();
    await vi.waitFor(() => expect(decoders[0].state).toBe("closed"));
    auto = false;
    const next = decoder.decode(new Uint8Array(DELTA));
    decoders[1].init.error(new Error("broken"));
    await expect(next()).rejects.toThrow("broken");
  });
});

describe("supportsH264", () => {
  const ask = async () =>
    (
      await import("@/features/remote-desktop/rdp-graphics-decoder")
    ).supportsH264();

  it("says yes when any way of decoding works", async () => {
    FakeDecoder.supported = (way) => way === "no-preference";
    expect(await ask()).toBe(true);
  });

  it("says no without a decoder, the codec or WebGL", async () => {
    FakeDecoder.supported = () => false;
    expect(await ask()).toBe(false);
    vi.resetModules();
    vi.stubGlobal("VideoDecoder", undefined);
    expect(await ask()).toBe(false);
    vi.resetModules();
    vi.stubGlobal("VideoDecoder", FakeDecoder);
    FakeDecoder.supported = () => {
      throw new Error("no");
    };
    expect(await ask()).toBe(false);
    vi.resetModules();
    FakeDecoder.supported = () => true;
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    expect(await ask()).toBe(false);
  });
});
