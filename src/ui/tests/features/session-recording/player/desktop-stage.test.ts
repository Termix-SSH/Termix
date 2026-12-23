import { beforeEach, describe, expect, it, vi } from "vitest";

const guac = vi.hoisted(() => ({
  clients: [] as Array<Record<string, any>>,
  imported: [] as unknown[],
}));
const video = vi.hoisted(() => ({
  left: 0,
  close: vi.fn(),
  hooks: null as null | { onUnsupported: () => void },
}));

vi.mock("@/features/remote-desktop/rustdesk-video", () => ({
  rustdeskVideoPlayer: (
    _stream: unknown,
    _layer: unknown,
    mimetype: string,
    hooks: { onUnsupported: () => void },
  ) => {
    if (mimetype === "video/other") return null;
    video.hooks = hooks;
    return { sync: () => {}, close: video.close, waiting: () => video.left };
  },
}));
vi.mock("guacamole-common-js", () => {
  class Tunnel {
    oninstruction: null | ((opcode: string, args: string[]) => void) = null;
  }
  class Client {
    element = document.createElement("canvas");
    heard: string[] = [];
    connected = false;
    held = false;
    flushes: Array<() => void> = [];
    onvideo: any = null;
    display = {
      cursorX: 60,
      cursorY: 30,
      cursorHotspotX: 10,
      cursorHotspotY: 5,
      width: 0,
      height: 0,
      scaled: 0,
      onresize: null as null | (() => void),
      getElement: () => this.element,
      getWidth: () => this.display.width,
      getHeight: () => this.display.height,
      scale: (value: number) => {
        this.display.scaled = value;
      },
      flush: (done: () => void) => {
        if (this.held) this.flushes.push(done);
        else done();
      },
      flatten: () => "flat",
      getDefaultLayer: () => ({ getCanvas: () => "main" }),
      getCursorLayer: () => ({
        width: 8,
        height: 8,
        getCanvas: () => "pointer",
      }),
    };
    constructor(tunnel: Tunnel) {
      tunnel.oninstruction = (opcode, args) => {
        this.heard.push(opcode);
        if (opcode === "size") {
          this.display.width = Number(args[1]);
          this.display.height = Number(args[2]);
          this.display.onresize?.();
        }
      };
      guac.clients.push(this);
    }
    getDisplay = () => this.display;
    connect() {
      this.connected = true;
    }
    disconnect() {
      this.connected = false;
    }
    exportState = (done: (state: unknown) => void) =>
      done({ layers: { 0: { url: "x".repeat(50) }, 1: {} } });
    importState = (state: unknown, done: () => void) => {
      guac.imported.push(state);
      done();
    };
  }
  return { default: { Client, Tunnel } };
});

import { DesktopStage } from "@/features/session-recording/player/desktop-stage";

let parent: HTMLElement;
let stage: DesktopStage;
const unsupported = vi.fn();
const apply = (...rows: Array<[string, ...string[]]>) =>
  stage.apply({
    at: 0,
    end: 0,
    active: true,
    data: rows.map(([opcode, ...args]) => ({ opcode, args, start: 0, end: 0 })),
  });

beforeEach(() => {
  guac.clients.length = 0;
  guac.imported.length = 0;
  video.left = 0;
  vi.clearAllMocks();
  parent = document.createElement("div");
  stage = new DesktopStage(parent, unsupported);
});

describe("the desktop a recording plays on", () => {
  it("leaves out what is only for a live client", () => {
    apply(["size", "0", "200", "100"], ["error", "x"], ["audio"], ["rect"]);
    expect(guac.clients[0].heard).toEqual(["size", "rect"]);
    expect([stage.width, stage.height]).toEqual([200, 100]);
  });

  it("scales to the room, larger only when asked, also after a resize", () => {
    const resized = vi.fn();
    stage.onResize = resized;
    apply(["size", "0", "200", "100"]);
    const { display } = guac.clients[0];
    stage.fit(100, 100, false);
    expect(display.scaled).toBe(0.5);
    stage.fit(400, 400, false);
    expect(display.scaled).toBe(1);
    stage.fit(400, 400, true);
    expect(display.scaled).toBe(2);
    apply(["size", "0", "800", "100"]);
    expect(display.scaled).toBe(0.5);
    expect(resized).toHaveBeenCalledTimes(2);
  });

  it("keeps the old picture until the new one is drawn", async () => {
    const [first] = guac.clients;
    stage.reset();
    const second = guac.clients[1];
    expect([...parent.children]).toEqual([first.element]);
    await stage.settle();
    expect([...parent.children]).toEqual([second.element]);
    expect(first.connected).toBe(false);
    stage.reset();
    stage.destroy();
    expect(parent.children).toHaveLength(0);
  });

  it("saves a screen and loads it into a new one", async () => {
    const saved = (await stage.save())!;
    expect(saved.size).toBe(100);
    await stage.load(saved.state);
    expect(guac.imported).toEqual([saved.state]);
    expect(guac.clients).toHaveLength(2);
  });

  it("is busy while pictures or video wait, and never saves video", async () => {
    guac.clients[0].held = true;
    for (let i = 0; i < 61; i++) apply(["sync", String(i)]);
    expect(stage.busy()).toBe(true);
    guac.clients[0].flushes.forEach((done: () => void) => done());
    expect(stage.busy()).toBe(false);
    guac.clients[0].held = false;

    expect(guac.clients[0].onvideo({}, {}, "video/other")).toBeNull();
    guac.clients[0].onvideo({}, {}, "video/rustdesk");
    video.left = 21;
    expect(stage.busy()).toBe(true);
    setTimeout(() => (video.left = 0), 5);
    await stage.settle();
    expect(stage.busy()).toBe(false);
    expect(await stage.save()).toBeNull();
    video.hooks!.onUnsupported();
    expect(unsupported).toHaveBeenCalled();
    stage.destroy();
    expect(video.close).toHaveBeenCalled();
  });

  it("draws the screen and its pointer into another size", () => {
    const context = { fillRect: vi.fn(), drawImage: vi.fn() };
    const drawTo = () => stage.drawTo(context as never, 100, 100);
    drawTo();
    expect(context.drawImage).not.toHaveBeenCalled();
    apply(["size", "0", "200", "100"]);
    drawTo();
    expect(context.drawImage.mock.calls).toEqual([
      ["main", 0, 0, 200, 100, 0, 25, 100, 50],
      ["pointer", 0, 0, 8, 8, 25, 37.5, 4, 4],
    ]);
    apply(["size", "1", "200", "100"]);
    drawTo();
    expect(context.drawImage.mock.calls[2][0]).toBe("flat");
  });
});
