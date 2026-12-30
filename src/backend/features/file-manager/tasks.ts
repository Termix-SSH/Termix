import crypto from "node:crypto";

type TaskEvent = Record<string, unknown>;

interface TaskEnd {
  /** A code the browser has words for, like "sudo" or "noShell". */
  error?: string;
  /** The result cap was reached. */
  truncated?: boolean;
  /** Some folders or files could not be read. */
  skipped?: boolean;
}

export interface TaskHandle {
  signal: AbortSignal;
  /** size is roughly the bytes the event holds, for the buffer limit. */
  emit(event: TaskEvent, size?: number): void;
  /** Waits until the browser has read most of it, so nothing is dropped. */
  room(): Promise<void>;
  finish(end?: TaskEnd): void;
}

export interface TaskPage extends TaskEnd {
  events: TaskEvent[];
  cursor: number;
  done: boolean;
  /** Older events were thrown away before they were read. */
  dropped: boolean;
}

interface Task {
  userId: string;
  sessionId: string;
  abort: AbortController;
  events: { event: TaskEvent; size: number }[];
  /** Sequence number of events[0]. */
  first: number;
  bytes: number;
  done: boolean;
  end: TaskEnd;
  waiting: number;
  seen: number;
  wake: Set<() => void>;
  /** Producers waiting for the browser to catch up. */
  full: Set<() => void>;
}

const MAX_BUFFER_BYTES = 4 * 1024 * 1024;
const ROOM_BYTES = 1024 * 1024;
const MAX_PAGE_EVENTS = 2000;
const IDLE_MS = 30_000;
const MAX_PER_USER = 8;

/**
 * Work that runs on a host while the browser asks for its results, like a
 * search or following a log. A task nobody asks about is stopped.
 */
export class HostTasks {
  private readonly tasks = new Map<string, Task>();

  start(
    userId: string,
    sessionId: string,
    run: (task: TaskHandle) => Promise<void>,
  ): string {
    const mine = [...this.tasks].filter(([, task]) => task.userId === userId);
    for (const [id] of mine.slice(
      0,
      Math.max(0, mine.length - MAX_PER_USER + 1),
    )) {
      this.drop(id);
    }

    const id = crypto.randomUUID();
    const task: Task = {
      userId,
      sessionId,
      abort: new AbortController(),
      events: [],
      first: 0,
      bytes: 0,
      done: false,
      end: {},
      waiting: 0,
      seen: Date.now(),
      wake: new Set(),
      full: new Set(),
    };
    this.tasks.set(id, task);

    const wake = () => this.release(task.wake);
    const handle: TaskHandle = {
      signal: task.abort.signal,
      emit: (event, size = 200) => {
        if (task.done || task.abort.signal.aborted) return;
        task.events.push({ event, size });
        task.bytes += size;
        while (task.bytes > MAX_BUFFER_BYTES && task.events.length > 1) {
          task.bytes -= task.events.shift()!.size;
          task.first++;
        }
        wake();
      },
      room: () =>
        task.bytes <= ROOM_BYTES || task.abort.signal.aborted
          ? Promise.resolve()
          : new Promise((resolve) => task.full.add(resolve)),
      finish: (end = {}) => {
        if (task.done) return;
        task.done = true;
        task.end = end;
        wake();
      },
    };
    // Producers name their own errors; anything they throw stays here.
    void run(handle).then(
      () => handle.finish(),
      () => handle.finish({ error: "failed" }),
    );
    return id;
  }

  /**
   * The events from `after` on, waiting up to waitMs for the first one. Events
   * before `after` were received and are forgotten. Null for a task that is
   * not this user's.
   */
  async poll(
    userId: string,
    id: string,
    after: number,
    waitMs: number,
  ): Promise<TaskPage | null> {
    const task = this.tasks.get(id);
    if (!task || task.userId !== userId) return null;

    while (task.first < after && task.events.length > 0) {
      task.bytes -= task.events.shift()!.size;
      task.first++;
    }
    if (task.bytes <= ROOM_BYTES) this.release(task.full);
    if (!task.done && task.events.length === 0 && waitMs > 0) {
      task.waiting++;
      await new Promise<void>((resolve) => {
        const wake = () => {
          clearTimeout(timer);
          task.wake.delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, waitMs);
        task.wake.add(wake);
      });
      task.waiting--;
    }
    task.seen = Date.now();

    const events = task.events.slice(0, MAX_PAGE_EVENTS).map((e) => e.event);
    const cursor = task.first + events.length;
    const done = task.done && events.length === task.events.length;
    return {
      events,
      cursor,
      done,
      dropped: after < task.first,
      ...(done ? task.end : {}),
    };
  }

  sessionOf(userId: string, id: string): string | undefined {
    const task = this.tasks.get(id);
    return task?.userId === userId ? task.sessionId : undefined;
  }

  stop(userId: string, id: string): boolean {
    if (this.tasks.get(id)?.userId !== userId) return false;
    this.drop(id);
    return true;
  }

  /** Stops what nobody has asked about for a while. */
  sweep(now = Date.now()): void {
    for (const [id, task] of this.tasks) {
      if (task.waiting === 0 && now - task.seen > IDLE_MS) this.drop(id);
    }
  }

  stopAll(): void {
    for (const id of [...this.tasks.keys()]) this.drop(id);
  }

  private drop(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    this.tasks.delete(id);
    task.abort.abort();
    this.release(task.wake);
    this.release(task.full);
  }

  private release(waiting: Set<() => void>): void {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
}
