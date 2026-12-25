import Guacamole from "guacamole-common-js";
import {
  rustdeskVideoPlayer,
  type RustdeskVideoPlayer,
} from "@/features/remote-desktop/rustdesk-video";
import type { RecordedInstruction } from "@/types/session-recording/guacamole";
import type { Frame } from "./frames";
import type { SavedScreen, Stage } from "./playback";

const MAX_WAITING_FRAMES = 60;
const MAX_WAITING_VIDEO = 20;
/** One picture that never loads must not hold up the rest. */
const SETTLE_MS = 5000;

/** Messages for a live client that end the session or make noise. */
const LEFT_OUT = new Set(["disconnect", "error", "audio", "required", "nop"]);

interface Screen {
  client: Guacamole.Client;
  tunnel: Guacamole.Tunnel;
  element: HTMLElement;
  videos: RustdeskVideoPlayer[];
  /** Synced frames whose pictures are still loading. */
  waiting: number;
  /** Has layers over the main one. */
  layered: boolean;
}

const within = (work: Promise<void>, ms: number) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

/** Draws a remote desktop recording, scaled to the room there is. */
export class DesktopStage implements Stage<RecordedInstruction[]> {
  readonly saveEvery = 16 * 1024 * 1024;
  /** The recording changed its size. */
  onResize: () => void = () => {};
  private screen: Screen;
  /** Stays in view until the new screen has something to show. */
  private old: Screen | null = null;
  private room: { width: number; height: number; larger: boolean } | null =
    null;

  constructor(
    private readonly parent: HTMLElement,
    private readonly onUnsupported: () => void,
  ) {
    this.screen = this.open();
    parent.append(this.screen.element);
  }

  get width(): number {
    return this.screen.client.getDisplay().getWidth();
  }

  get height(): number {
    return this.screen.client.getDisplay().getHeight();
  }

  apply({ data }: Frame<RecordedInstruction[]>): void {
    const { screen } = this;
    for (const { opcode, args } of data) {
      if (LEFT_OUT.has(opcode)) continue;
      if (opcode === "size" && Number(args[0]) > 0) screen.layered = true;
      screen.tunnel.oninstruction?.(opcode, args);
    }
    screen.waiting++;
    screen.client.getDisplay().flush(() => screen.waiting--);
  }

  busy(): boolean {
    return (
      this.screen.waiting > MAX_WAITING_FRAMES ||
      this.videoWaiting() > MAX_WAITING_VIDEO
    );
  }

  async settle(): Promise<void> {
    const { screen } = this;
    await within(
      new Promise((resolve) => screen.client.getDisplay().flush(resolve)),
      SETTLE_MS,
    );
    const deadline = performance.now() + SETTLE_MS;
    while (this.videoWaiting() > 0 && performance.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    this.showNew();
  }

  reset(): void {
    this.showNew();
    this.old = this.screen;
    this.screen = this.open();
  }

  async save(): Promise<SavedScreen | null> {
    const { screen } = this;
    // A video can only go on from its own key frames.
    if (screen.videos.length > 0) return null;
    const state = await new Promise<Guacamole.ClientState>((resolve) =>
      screen.client.exportState(resolve),
    );
    const size = Object.values(state.layers).reduce(
      (sum, layer) => sum + (layer.url?.length ?? 0) * 2,
      0,
    );
    return { size, state };
  }

  load(state: unknown): Promise<void> {
    this.reset();
    const { client } = this.screen;
    return within(
      new Promise((resolve) =>
        client.importState(state as Guacamole.ClientState, resolve),
      ),
      SETTLE_MS,
    );
  }

  destroy(): void {
    this.showNew();
    this.close(this.screen);
  }

  fit(width: number, height: number, larger: boolean): void {
    this.room = { width, height, larger };
    if (!this.width || !this.height || width <= 0 || height <= 0) return;
    const scale = Math.min(width / this.width, height / this.height);
    this.screen.client.getDisplay().scale(larger ? scale : Math.min(scale, 1));
  }

  /** Draws the screen with its pointer, to fill the given size. */
  drawTo(
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    const display = this.screen.client.getDisplay();
    context.fillRect(0, 0, width, height);
    if (!this.width || !this.height) return;
    const scale = Math.min(width / this.width, height / this.height);
    const left = (width - this.width * scale) / 2;
    const top = (height - this.height * scale) / 2;
    // A layer's own canvas is a little larger than the layer.
    context.drawImage(
      this.screen.layered
        ? display.flatten()
        : display.getDefaultLayer().getCanvas(),
      0,
      0,
      this.width,
      this.height,
      left,
      top,
      this.width * scale,
      this.height * scale,
    );
    const pointer = display.getCursorLayer();
    if (pointer.width > 0 && pointer.height > 0) {
      context.drawImage(
        pointer.getCanvas(),
        0,
        0,
        pointer.width,
        pointer.height,
        left + (display.cursorX - display.cursorHotspotX) * scale,
        top + (display.cursorY - display.cursorHotspotY) * scale,
        pointer.width * scale,
        pointer.height * scale,
      );
    }
  }

  private open(): Screen {
    // The base class connects to nothing and sends nothing.
    const tunnel = new Guacamole.Tunnel();
    const client = new Guacamole.Client(tunnel);
    const display = client.getDisplay();
    const screen: Screen = {
      client,
      tunnel,
      element: display.getElement(),
      videos: [],
      waiting: 0,
      layered: false,
    };
    client.onvideo = (stream, layer, mimetype) => {
      const player = rustdeskVideoPlayer(stream, layer, mimetype, {
        onUnsupported: this.onUnsupported,
        onRefresh: () => {},
      });
      if (player) screen.videos.push(player);
      return player;
    };
    display.onresize = () => {
      if (screen !== this.screen) return;
      if (this.room)
        this.fit(this.room.width, this.room.height, this.room.larger);
      this.onResize();
    };
    client.connect();
    return screen;
  }

  private close({ client, element, videos }: Screen): void {
    for (const video of videos) video.close();
    client.disconnect();
    element.remove();
  }

  private showNew(): void {
    if (!this.old) return;
    this.parent.append(this.screen.element);
    this.close(this.old);
    this.old = null;
  }

  private videoWaiting(): number {
    return this.screen.videos.reduce((sum, video) => sum + video.waiting(), 0);
  }
}
