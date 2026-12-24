import { randomUUID } from "node:crypto";
import { Transform, type Readable } from "node:stream";

/** Small pieces keep a slow transfer smooth and a fast one cheap. */
const PIECE = 64 * 1024;
/** How far a bucket may run ahead after a pause, in seconds. */
const BURST_S = 0.1;
/** A flow that asked for nothing this long gives up its turn. */
const QUIET_MS = 500;
const DEFAULT_TTL_MS = 5_000;
const KEEP_FLOW_MS = 10 * 60_000;
const MAX_FLOWS = 1000;

interface Waiter {
  bytes: number;
  alive: () => boolean;
  go: () => void;
}

/** A stream that asks before each piece may go on. */
function pieces(take: Flow["take"]): Transform {
  const stream: Transform = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const step = (from: number): void => {
        for (let at = from; at < chunk.length; at += PIECE) {
          if (stream.destroyed) return done();
          const piece = chunk.subarray(at, at + PIECE);
          const wait = take(piece.length, () => !stream.destroyed);
          if (wait) {
            void wait.then(() => {
              if (!stream.destroyed) stream.push(piece);
              step(at + PIECE);
            });
            return;
          }
          stream.push(piece);
        }
        done();
      };
      step(0);
    },
  });
  return stream;
}

/** The line at one speed, shared by the flows that wait for it. */
class Bucket {
  private tokens = 0;
  private filledAt = Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly queues = new Map<string, Waiter[]>();
  /** Bytes each flow got. The one with the least goes next. */
  private readonly served = new Map<string, { bytes: number; at: number }>();
  private rate = 0;

  setRate(rate: number): void {
    if (rate === this.rate) return;
    this.fill();
    // What the old speed still owed must not hold up a faster one.
    this.tokens = Math.max(this.tokens, -rate);
    this.rate = rate;
    this.pump();
  }

  take(
    flow: string,
    bytes: number,
    alive: () => boolean,
  ): Promise<void> | undefined {
    if (this.rate <= 0) return undefined;
    return new Promise((go) => {
      const queue = this.queues.get(flow);
      if (queue) queue.push({ bytes, alive, go });
      else {
        this.join(flow);
        this.queues.set(flow, [{ bytes, alive, go }]);
      }
      this.pump();
    });
  }

  /** A flow that was quiet starts level with the others, not ahead. */
  private join(flow: string): void {
    const now = Date.now();
    const own = this.served.get(flow);
    if (own && now - own.at < QUIET_MS) return;
    let least = Infinity;
    for (const [id, other] of this.served) {
      if (id === flow) continue;
      if (this.queues.has(id) || now - other.at < QUIET_MS)
        least = Math.min(least, other.bytes);
      else this.served.delete(id);
    }
    this.served.set(flow, {
      bytes: least === Infinity ? 0 : Math.max(own?.bytes ?? 0, least),
      at: now,
    });
  }

  private fill(): void {
    const now = Date.now();
    this.tokens = Math.min(
      Math.max(this.rate * BURST_S, 1),
      this.tokens + (this.rate * (now - this.filledAt)) / 1000,
    );
    this.filledAt = now;
  }

  private next(): string | null {
    let best: string | null = null;
    let least = Infinity;
    for (const id of this.queues.keys()) {
      const { bytes } = this.served.get(id)!;
      if (bytes < least) {
        least = bytes;
        best = id;
      }
    }
    return best;
  }

  private pump(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.fill();
    for (;;) {
      const id = this.next();
      if (id === null) return;
      if (this.rate > 0 && this.tokens <= 0) break;
      const queue = this.queues.get(id)!;
      const waiter = queue.shift()!;
      if (queue.length === 0) this.queues.delete(id);
      // A stopped transfer must not use up the line.
      const own = this.served.get(id)!;
      own.at = Date.now();
      if (this.rate > 0 && waiter.alive()) {
        this.tokens -= waiter.bytes;
        own.bytes += waiter.bytes;
      }
      waiter.go();
    }
    const wait = (-this.tokens / this.rate) * 1000;
    this.timer = setTimeout(() => this.pump(), Math.max(1, Math.ceil(wait)));
    this.timer.unref?.();
  }
}

interface FlowState {
  /** Null follows the user's setting, 0 is no limit. */
  limit: number | null;
  own: Bucket;
  open: number;
  usedAt: number;
}

interface UserState {
  shared: Bucket;
  rate: number;
  loadedAt: number;
  loading: Promise<void> | null;
  flows: Map<string, FlowState>;
}

/** One transfer's place in the line. */
export interface Flow {
  /** Waits until `bytes` may move. Undefined when nothing holds it back. */
  take(bytes: number, alive?: () => boolean): Promise<void> | undefined;
  /** True when a limit applies right now. */
  limited(): Promise<boolean>;
  /** A stream that lets data through at the flow's speed. */
  stream(): Transform;
  /**
   * The same data at the flow's speed. Destroy it to give up: the rest of
   * the source is then thrown away, so its request can end.
   */
  through(source: Readable): Transform;
  /** Call once when the request or transfer ended. */
  close(): void;
}

/**
 * Speed limits for file transfers. Each user has one shared speed, split
 * evenly between their running transfers. A transfer can also get a speed of
 * its own, which then no longer counts against the shared one.
 */
export class SpeedLimits {
  private source: (userId: string) => Promise<number> = async () => 0;
  private readonly users = new Map<string, UserState>();

  /** How to read a user's default in bytes per second, 0 for none. */
  setSource(source: (userId: string) => Promise<number>): void {
    this.source = source;
    for (const user of this.users.values()) user.loadedAt = 0;
  }

  private user(userId: string): UserState {
    let user = this.users.get(userId);
    if (!user) {
      user = {
        shared: new Bucket(),
        rate: 0,
        loadedAt: 0,
        loading: null,
        flows: new Map(),
      };
      this.users.set(userId, user);
    }
    return user;
  }

  /** Reads the setting again now and then, so a change reaches running work. */
  private load(userId: string, user: UserState): Promise<void> {
    if (user.loading && Date.now() - user.loadedAt < DEFAULT_TTL_MS)
      return user.loading;
    user.loadedAt = Date.now();
    user.loading = this.source(userId)
      .catch(() => user.rate)
      .then((rate) => {
        user.rate = Number.isFinite(rate) && rate > 0 ? rate : 0;
        user.shared.setRate(user.rate);
      });
    return user.loading;
  }

  private state(user: UserState, id: string): FlowState {
    let flow = user.flows.get(id);
    if (!flow) {
      const old = Date.now() - KEEP_FLOW_MS;
      for (const [key, value] of user.flows) {
        if (value.open === 0 && value.usedAt < old) user.flows.delete(key);
      }
      flow = { limit: null, own: new Bucket(), open: 0, usedAt: Date.now() };
      user.flows.set(id, flow);
    }
    return flow;
  }

  /** Gives one transfer its own speed. Null puts it back on the default. */
  set(userId: string, id: string, limit: number | null): void {
    const user = this.user(userId);
    if (!user.flows.has(id) && user.flows.size >= MAX_FLOWS) return;
    const flow = this.state(user, id);
    flow.limit = limit;
    flow.usedAt = Date.now();
    flow.own.setRate(limit ?? 0);
  }

  flow(userId: string, id: string = randomUUID()): Flow {
    const user = this.user(userId);
    const flow = this.state(user, id);
    flow.open += 1;
    const first = this.load(userId, user);
    let ready = false;
    void first.then(() => {
      ready = true;
    });
    let closed = false;

    const take = (bytes: number, alive: () => boolean = () => true) => {
      const { limit } = flow;
      if (limit === null) {
        void this.load(userId, user);
        if (!ready) return first.then(() => take(bytes, alive));
        return user.shared.take(id, bytes, alive);
      }
      return limit > 0 ? flow.own.take(id, bytes, alive) : undefined;
    };

    const stream = () => pieces(take);
    return {
      take,
      limited: async () => {
        await first;
        return (flow.limit ?? user.rate) > 0;
      },
      stream,
      through: (source) => {
        const gate = stream();
        source.once("error", (error) => gate.destroy(error));
        source.once("close", () => {
          if (!source.readableEnded) gate.destroy(new Error("Cut off"));
        });
        gate.once("close", () => {
          if (source.readableEnded || source.destroyed) return;
          source.unpipe(gate);
          source.resume();
        });
        return source.pipe(gate);
      },
      close: () => {
        if (closed) return;
        closed = true;
        flow.open -= 1;
        flow.usedAt = Date.now();
        if (flow.open === 0 && flow.limit === null) user.flows.delete(id);
      },
    };
  }
}

export const speedLimits = new SpeedLimits();

/** The setting is in MB/s. Anything below 10 KB/s would only look stuck. */
export function limitFromSetting(value: unknown): number {
  const megabytes = Number(value);
  if (!(megabytes > 0) || !Number.isFinite(megabytes)) return 0;
  return Math.max(10 * 1024, Math.round(megabytes * 1024 * 1024));
}

/** A transfer id a client may send along, so its speed can be changed. */
export function transferIdOf(value: unknown): string | undefined {
  return typeof value === "string" && /^[\w-]{8,64}$/.test(value)
    ? value
    : undefined;
}
