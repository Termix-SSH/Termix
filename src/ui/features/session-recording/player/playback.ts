import type { RecordingIndex, SeekPoint } from "@/types/session-recording/api";
import type { ByteSource } from "./byte-source";
import { FrameReader, type Frame, type FrameParser } from "./frames";

export interface SavedScreen {
  /** Roughly how much memory it takes. */
  size: number;
  state: unknown;
}

/** Where a recording is drawn. Frames come in order. */
export interface Stage<Data> {
  /** At least this many bytes of recording go between two saved screens. */
  readonly saveEvery: number;
  apply(frame: Frame<Data>): void;
  /** Too much is waiting to be drawn. */
  busy(): boolean;
  /** Resolves when everything so far is drawn. */
  settle(): Promise<void>;
  /** Back to an empty screen. */
  reset(): void;
  /** The screen after the last frame. Null when it can't be kept. */
  save(): Promise<SavedScreen | null>;
  load(state: unknown): Promise<void>;
  destroy(): void;
}

export interface PlaybackState {
  /** Milliseconds since the start. */
  position: number;
  playing: boolean;
  seeking: boolean;
  ended: boolean;
  speed: number;
  skipIdle: boolean;
  failed: boolean;
}

/** Nothing new for this long counts as idle. */
const IDLE_MS = 1000;
/** How long before the next change playing goes on after a skip. */
const LEAD_MS = 250;
/** A background tab or a slow frame doesn't jump ahead. */
const MAX_STEP_MS = 250;
/** Drawing a long stretch lets the page breathe this often. */
const WORK_MS = 24;
const MAX_SAVED_BYTES = 64 * 1024 * 1024;
const MAX_SAVED = 64;

interface Restart {
  at: number;
  offset: number;
  saved?: SavedScreen;
  point?: SeekPoint;
}

const pause = () => new Promise<void>((resolve) => setTimeout(resolve));

/**
 * Plays one recording onto a stage. A seek starts from the closest known
 * screen before the time, saved while playing or marked in the file, and
 * draws from there on.
 */
export class Playback<Data> {
  private state: PlaybackState;
  private readonly listeners = new Set<() => void>();
  private reader: FrameReader<Data>;
  private saves: Restart[] = [];
  private spacing: number;
  /** The time and the end of the last frame drawn. */
  private drawnAt = -1;
  private drawnTo = 0;
  private lastActive = 0;
  private wanted: number | null = null;
  private working: Promise<void> | null = null;
  private waiting = false;
  private raf = 0;
  private tickedAt = 0;
  private toldAt = 0;
  private closed = false;

  constructor(
    private readonly source: ByteSource,
    private readonly index: RecordingIndex,
    private readonly parse: FrameParser<Data>,
    private readonly stage: Stage<Data>,
    options: { speed?: number; skipIdle?: boolean } = {},
  ) {
    this.state = {
      position: 0,
      playing: false,
      seeking: false,
      ended: false,
      speed: options.speed ?? 1,
      skipIdle: options.skipIdle ?? false,
      failed: false,
    };
    this.reader = new FrameReader(source, parse);
    this.spacing = Math.max(stage.saveEvery, source.size / MAX_SAVED);
  }

  get duration(): number {
    return this.index.durationMs;
  }

  getState = (): PlaybackState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  play(): void {
    if (this.closed || this.state.playing) return;
    if (this.state.ended) void this.seek(0);
    this.set({ playing: true, ended: false });
    this.start();
  }

  pause(): void {
    cancelAnimationFrame(this.raf);
    this.set({ playing: false });
  }

  toggle(): void {
    if (this.state.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: number): void {
    this.set({ speed });
  }

  setSkipIdle(skipIdle: boolean): void {
    this.set({ skipIdle });
  }

  /** Goes to a time. The newest call wins when several come at once. */
  seek(position: number): Promise<void> {
    if (this.closed) return Promise.resolve();
    const target = Math.min(Math.max(position, 0), this.duration);
    this.wanted = target;
    this.set({ position: target, seeking: true, ended: false });
    this.working ??= this.goToWanted().finally(() => {
      this.working = null;
    });
    return this.working;
  }

  close(): void {
    this.closed = true;
    cancelAnimationFrame(this.raf);
    this.listeners.clear();
    this.saves = [];
    this.stage.destroy();
  }

  private set(patch: Partial<PlaybackState>): void {
    if (this.closed) return;
    this.state = { ...this.state, ...patch };
    this.toldAt = performance.now();
    for (const listener of this.listeners) listener();
  }

  private fail = (error: unknown): void => {
    if (this.closed) return;
    console.error("[recording] playback stopped", error);
    cancelAnimationFrame(this.raf);
    this.wanted = null;
    this.set({ playing: false, seeking: false, failed: true });
  };

  private async goToWanted(): Promise<void> {
    try {
      while (this.wanted !== null && !this.closed) {
        const target = this.wanted;
        this.wanted = null;
        await this.goTo(target);
      }
    } catch (error) {
      this.fail(error);
      return;
    }
    this.set({ seeking: false, failed: false });
    if (this.state.playing) this.start();
  }

  private async goTo(target: number): Promise<void> {
    const start = this.restartBefore(target);
    if (target < this.drawnAt || start.offset > this.drawnTo) {
      await this.stage.settle();
      await this.restart(start);
    }
    let busySince = performance.now();
    while (!this.closed && this.wanted === null) {
      const frame = this.reader.peek();
      if (!frame) {
        if (await this.reader.fill()) continue;
        break;
      }
      if (frame.at > target) break;
      this.draw();
      if (this.stage.busy()) await this.stage.settle();
      if (performance.now() - busySince > WORK_MS) {
        await pause();
        busySince = performance.now();
      }
    }
    await this.stage.settle();
    this.lastActive = target;
  }

  private restartBefore(target: number): Restart {
    let best: Restart = { at: 0, offset: 0 };
    for (const point of this.index.points) {
      if (point.at <= target && point.offset > best.offset) {
        best = { at: point.at, offset: point.offset, point };
      }
    }
    for (const saved of this.saves) {
      if (saved.saved && saved.at <= target && saved.offset > best.offset) {
        best = saved;
      }
    }
    return best;
  }

  private async restart({ at, offset, saved, point }: Restart): Promise<void> {
    if (saved) await this.stage.load(saved.state);
    else this.stage.reset();
    for (const [start, end] of point?.before ?? []) {
      const bytes = await this.source.read(start, end);
      const { frames } = this.parse(bytes, start, true);
      for (const frame of frames) this.stage.apply(frame);
    }
    this.reader = new FrameReader(this.source, this.parse, offset);
    this.drawnAt = at;
    this.drawnTo = offset;
  }

  private draw(): void {
    const frame = this.reader.take()!;
    this.stage.apply(frame);
    this.drawnAt = Math.max(this.drawnAt, frame.at);
    this.drawnTo = frame.end;
    if (frame.active) this.lastActive = frame.at;
    if (frame.end - this.lastKnownScreen(frame.end) >= this.spacing) {
      this.save(frame);
    }
  }

  /** The newest offset at or before this one that a seek can start from. */
  private lastKnownScreen(offset: number): number {
    let best = 0;
    for (const { offset: known } of [...this.saves, ...this.index.points]) {
      if (known <= offset && known > best) best = known;
    }
    return best;
  }

  private save({ at, end }: Frame<Data>): void {
    const entry: Restart = { at, offset: end };
    this.saves.push(entry);
    void this.stage.save().then(
      (saved) => {
        entry.saved = saved ?? undefined;
        if (!saved) this.saves = this.saves.filter((save) => save !== entry);
        this.trim();
      },
      () => {
        this.saves = this.saves.filter((save) => save !== entry);
      },
    );
  }

  /** Drops every second screen when they take too much memory. */
  private trim(): void {
    const total = this.saves.reduce(
      (sum, { saved }) => sum + (saved?.size ?? 0),
      0,
    );
    if (total <= MAX_SAVED_BYTES) return;
    this.saves.sort((a, b) => a.offset - b.offset);
    this.saves = this.saves.filter((_, index) => index % 2 === 0);
    this.spacing *= 2;
  }

  private start(): void {
    cancelAnimationFrame(this.raf);
    this.tickedAt = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    if (this.closed || !this.state.playing || this.working) return;
    const step = Math.min(Math.max(now - this.tickedAt, 0), MAX_STEP_MS);
    this.tickedAt = now;
    if (!this.waiting) {
      try {
        this.advance(this.state.position + step * this.state.speed);
      } catch (error) {
        this.fail(error);
        return;
      }
    }
    if (this.state.playing) this.raf = requestAnimationFrame(this.tick);
  };

  private advance(target: number): void {
    let position = target;
    for (;;) {
      const frame = this.reader.peek();
      if (!frame) {
        if (this.reader.done) {
          if (this.isIdle(position)) position = this.duration;
          break;
        }
        this.wait(this.reader.fill());
        position = this.state.position;
        break;
      }
      if (frame.at > position) {
        if (this.isIdle(position)) this.skip(position);
        break;
      }
      if (this.stage.busy()) {
        position = Math.max(this.state.position, Math.min(position, frame.at));
        break;
      }
      this.draw();
    }
    if (position >= this.duration && !this.reader.peek() && this.reader.done) {
      this.set({ position: this.duration, playing: false, ended: true });
      return;
    }
    this.move(Math.min(position, this.duration));
  }

  private isIdle(position: number): boolean {
    return this.state.skipIdle && position - this.lastActive > IDLE_MS;
  }

  /** The position moves on every frame, the screen hears of it 10 times a second. */
  private move(position: number): void {
    this.state = { ...this.state, position };
    if (performance.now() - this.toldAt >= 100) this.set({});
  }

  private skip(position: number): void {
    const { reader } = this;
    this.wait(
      reader
        .find((frame) => frame.active)
        .then((next) => {
          if (this.closed || this.working || reader !== this.reader) return;
          const to = next ? next.at - LEAD_MS : this.duration;
          this.lastActive = Math.max(position, to);
          if (to > position) this.set({ position: to });
        }),
    );
  }

  private wait(work: Promise<unknown>): void {
    this.waiting = true;
    work.catch(this.fail).finally(() => {
      this.waiting = false;
    });
  }
}
