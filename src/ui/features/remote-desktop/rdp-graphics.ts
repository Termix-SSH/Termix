import { base64ToBytes } from "@/lib/base64";
import type Guacamole from "guacamole-common-js";
import {
  ColorPainter,
  neededArea,
  type ColorState,
} from "./rdp-graphics-colors";
import {
  BatchReader,
  readCommands,
  type GraphicsCommand,
  type Rect,
} from "./rdp-graphics-commands";
import { PictureDecoder } from "./rdp-graphics-decoder";

/** What the built-in engine sends RDP graphics as; matches the worker. */
const RDP_GRAPHICS_MIMETYPE = "video/x-termix-rdp-graphics";

/** Failures this close together mean the browser can't play it. */
const FAILURE_WINDOW_MS = 60_000;
const MAX_FAILURES = 3;
/** Automatic goes back to plain pictures when frames take this long. */
const SLOW_MS = 80;
const SLOW_FRAMES = 60;
const ERROR = 0x0200;

/** Kept for a whole session, since every new start gets a new player. */
export interface GraphicsHealth {
  failures: number[];
}

export interface GraphicsPlayer extends Guacamole.VideoPlayer {
  close(): void;
}

interface Surface {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  decoder: PictureDecoder;
  colors: ColorState | null;
  /** Where it is on the screen, once the server said so. */
  place: { x: number; y: number; width: number; height: number } | null;
  /** What changed since the last frame was shown. */
  changed: Rect | null;
}

type Step = () => void | Promise<void>;

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("No canvas");
  return context;
}

function changed(surface: Surface, r: Rect): void {
  const old = surface.changed;
  surface.changed = old
    ? {
        left: Math.min(old.left, r.left),
        top: Math.min(old.top, r.top),
        right: Math.max(old.right, r.right),
        bottom: Math.max(old.bottom, r.bottom),
      }
    : { ...r };
}

function whole(surface: Surface): Rect {
  const { width, height } = surface.canvas;
  return { left: 0, top: 0, right: width, bottom: height };
}

/** Holds the surfaces of one graphics session and draws them on a layer. */
class Graphics {
  /** As of the newest command read, which may be ahead of the drawing. */
  private readonly surfaces = new Map<number, Surface>();
  private readonly shown = new Set<Surface>();
  /** Every surface not freed yet, also one whose steps never ran. */
  private readonly open = new Set<Surface>();
  private readonly cache = new Map<number, Promise<ImageBitmap>>();
  private painter: ColorPainter | null = null;
  private copy = new Uint8Array(0);

  constructor(
    private readonly layer: Guacamole.Layer,
    private readonly onFrame: (frame: number) => void,
    private readonly onLost: () => void,
  ) {}

  /**
   * Reads a command now and gives back the drawing of it. Decoders get their
   * data here, so they work while earlier commands are still drawn.
   */
  step(command: GraphicsCommand): Step {
    switch (command.op) {
      case "reset":
        // The old picture stays until the next frame, a blank one would flash.
        return () => this.layer.resize(command.width, command.height);
      case "create": {
        const surface = this.create(command.width, command.height);
        this.open.add(surface);
        const old = this.surfaces.get(command.surface);
        this.surfaces.set(command.surface, surface);
        return () => {
          if (old) this.free(old);
          this.shown.add(surface);
        };
      }
      case "delete": {
        const surface = this.surfaces.get(command.surface);
        this.surfaces.delete(command.surface);
        return () => surface && this.free(surface);
      }
      case "end":
        return () => {
          this.show();
          this.onFrame(command.frame);
        };
      case "evict":
        return () => this.evict(command.slot);
      default: {
        const id = command.op === "copy" ? command.from : command.surface;
        const surface = this.surfaces.get(id);
        return surface ? this.draw(command, surface) : () => {};
      }
    }
  }

  private draw(
    command: Exclude<
      GraphicsCommand,
      { op: "reset" | "create" | "delete" | "end" | "evict" }
    >,
    surface: Surface,
  ): Step {
    switch (command.op) {
      case "map":
        return () => {
          surface.place = {
            x: command.x,
            y: command.y,
            width: command.width || surface.canvas.width,
            height: command.height || surface.canvas.height,
          };
          changed(surface, whole(surface));
        };
      case "fill":
        return () => {
          surface.context.fillStyle = command.color;
          for (const r of command.rects) {
            const { left, top } = r;
            surface.context.fillRect(left, top, r.right - left, r.bottom - top);
            changed(surface, r);
          }
        };
      case "copy": {
        const target = this.surfaces.get(command.to);
        return () => {
          const { left, top, right, bottom } = command.rect;
          const w = right - left;
          const h = bottom - top;
          if (!target || w <= 0 || h <= 0) return;
          for (const { x, y } of command.points) {
            target.context.drawImage(
              surface.canvas,
              ...([left, top, w, h, x, y, w, h] as const),
            );
            changed(target, { left: x, top: y, right: x + w, bottom: y + h });
          }
        };
      }
      case "store":
        return () => {
          const { left, top, right, bottom } = command.rect;
          this.evict(command.slot);
          if (right <= left || bottom <= top) return;
          const tile = createImageBitmap(
            surface.canvas,
            left,
            top,
            right - left,
            bottom - top,
          );
          tile.catch(() => {});
          this.cache.set(command.slot, tile);
        };
      case "paint":
        return async () => {
          const tile = await this.cache.get(command.slot);
          if (!tile) return;
          for (const { x, y } of command.points) {
            surface.context.drawImage(tile, x, y);
            changed(surface, {
              left: x,
              top: y,
              right: x + tile.width,
              bottom: y + tile.height,
            });
          }
        };
      case "image": {
        const type = command.data[0] === 0xff ? "image/jpeg" : "image/png";
        const loading = createImageBitmap(
          new Blob([command.data as BlobPart], { type }),
        );
        loading.catch(() => {});
        return async () => {
          const image = await loading;
          const { x, y } = command;
          surface.context.drawImage(image, x, y);
          changed(surface, {
            left: x,
            top: y,
            right: x + image.width,
            bottom: y + image.height,
          });
          image.close();
        };
      }
      case "video": {
        const picture = surface.decoder.decode(command.data);
        return async () => {
          const frame = await picture();
          try {
            await this.video(surface, command, frame);
          } finally {
            frame.close();
          }
        };
      }
    }
  }

  private async video(
    surface: Surface,
    { view, rects }: Extract<GraphicsCommand, { op: "video" }>,
    frame: VideoFrame,
  ): Promise<void> {
    const { format, codedWidth: width, codedHeight: height } = frame;
    if (format !== "I420" && format !== "NV12") {
      // Firefox gives finished colours, so there is nothing to add 4:4:4 to.
      if (view !== "main") {
        throw new UnsupportedError(`Pictures come as ${format}`);
      }
      this.copyRects(surface, frame, rects);
      return;
    }
    const area = neededArea(view, rects, width, height);
    if (!area) return;
    const rect = {
      x: area.left,
      y: area.top,
      width: area.right - area.left,
      height: area.bottom - area.top,
    };
    const size = frame.allocationSize({ rect });
    if (this.copy.length < size) this.copy = new Uint8Array(size);
    const layout = await frame.copyTo(this.copy, { rect });
    this.painter ??= new ColorPainter(this.onLost);
    const { canvas } = surface;
    surface.colors ??= this.painter.state(canvas.width, canvas.height);
    this.painter.paint(
      surface.colors,
      view,
      { format, data: this.copy, layout, area, width, height },
      rects,
    );
    this.copyRects(surface, this.painter.canvas, rects);
  }

  private copyRects(
    surface: Surface,
    source: CanvasImageSource,
    rects: Rect[],
  ): void {
    const { canvas, context } = surface;
    for (const r of rects) {
      const w = Math.min(r.right, canvas.width) - r.left;
      const h = Math.min(r.bottom, canvas.height) - r.top;
      if (w <= 0 || h <= 0) continue;
      const at = [r.left, r.top, w, h] as const;
      context.drawImage(source, ...at, ...at);
      changed(surface, r);
    }
  }

  private create(width: number, height: number): Surface {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return {
      canvas,
      context: context2d(canvas),
      decoder: new PictureDecoder(),
      colors: null,
      place: null,
      changed: null,
    };
  }

  private free(surface: Surface): void {
    this.open.delete(surface);
    this.shown.delete(surface);
    surface.decoder.close();
    if (surface.colors) this.painter?.free(surface.colors);
    // Safari keeps the memory of a canvas until it is empty.
    surface.canvas.width = 0;
    surface.canvas.height = 0;
  }

  private evict(slot: number): void {
    this.cache.get(slot)?.then(
      (tile) => tile.close(),
      () => {},
    );
    this.cache.delete(slot);
  }

  private show(): void {
    const context = this.layer.getCanvas().getContext("2d");
    if (!context) return;
    for (const surface of this.shown) {
      const { canvas, place, changed: r } = surface;
      if (!place || !r) continue;
      surface.changed = null;
      const left = Math.max(0, r.left);
      const top = Math.max(0, r.top);
      const w = Math.min(canvas.width, r.right) - left;
      const h = Math.min(canvas.height, r.bottom) - top;
      if (w <= 0 || h <= 0) continue;
      const scaleX = place.width / canvas.width;
      const scaleY = place.height / canvas.height;
      context.save();
      context.globalCompositeOperation = "source-over";
      if (scaleX === 1 && scaleY === 1) {
        context.drawImage(
          canvas,
          ...([left, top, w, h, place.x + left, place.y + top, w, h] as const),
        );
      } else {
        // Whole, so the edges of changed parts do not show when smoothed.
        context.drawImage(canvas, place.x, place.y, place.width, place.height);
      }
      context.restore();
    }
  }

  close(): void {
    for (const surface of this.open) this.free(surface);
    this.surfaces.clear();
    for (const slot of [...this.cache.keys()]) this.evict(slot);
    this.painter?.close();
    this.painter = null;
  }
}

/** Asking the server for a new start would not help. */
class UnsupportedError extends Error {}

/**
 * Plays the graphics commands of an RDP session into a layer: the browser
 * decodes H.264 and holds the picture. Returns null for other videos.
 */
export function rdpGraphicsPlayer(
  stream: Guacamole.InputStream,
  layer: Guacamole.Layer,
  mimetype: string,
  health: GraphicsHealth,
  onDrawn: () => void,
): GraphicsPlayer | null {
  if (!mimetype.startsWith(RDP_GRAPHICS_MIMETYPE)) return null;
  const automatic = mimetype.includes("mode=auto");
  const reader = new BatchReader();
  let closed = false;
  let queue = Promise.resolve();
  let idleSince = 0;
  let slowness = 0;
  let measured = 0;

  const close = () => {
    if (closed) return;
    closed = true;
    // After the step that runs now, which may still use a surface.
    void queue.then(() => graphics.close());
  };

  const giveUp = (error: unknown) => {
    if (closed) return;
    close();
    const now = Date.now();
    health.failures = health.failures.filter(
      (at) => now - at < FAILURE_WINDOW_MS,
    );
    health.failures.push(now);
    const plain =
      error instanceof UnsupportedError ||
      health.failures.length >= MAX_FAILURES;
    console.warn("RDP graphics stopped", error);
    stream.sendAck(plain ? "plain" : "restart", ERROR);
  };

  const graphics = new Graphics(
    layer,
    (frame) => {
      stream.sendAck(String(frame), 0);
      onDrawn();
    },
    () => giveUp(new Error("The graphics card was reset")),
  );

  const watchSpeed = (took: number) => {
    if (!automatic || document.hidden) return;
    measured++;
    slowness += (took - slowness) / Math.min(measured, SLOW_FRAMES);
    if (measured >= SLOW_FRAMES && slowness > SLOW_MS) {
      giveUp(new UnsupportedError("Too slow here"));
    }
  };

  const play = async (steps: Step[], arrived: number) => {
    const started = Math.max(arrived, idleSince);
    for (const step of steps) {
      if (closed) return;
      const waits = step();
      if (waits) await waits;
    }
    idleSince = performance.now();
    if (!closed) watchSpeed(idleSince - started);
  };

  stream.onblob = (data) => {
    if (closed) return;
    try {
      for (const batch of reader.push(base64ToBytes(data))) {
        const steps = readCommands(batch).map((c) => graphics.step(c));
        const arrived = performance.now();
        queue = queue.then(() => play(steps, arrived)).catch(giveUp);
      }
    } catch (error) {
      giveUp(error);
    }
  };
  stream.onend = close;

  return { sync: () => {}, close };
}
