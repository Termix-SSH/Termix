import { describe, expect, it } from "vitest";
import {
  HostTasks,
  type TaskHandle,
} from "../../../features/file-manager/tasks.js";

const MB = 1024 * 1024;

function start(tasks: HostTasks) {
  let handle!: TaskHandle;
  const id = tasks.start("u", "s", async (task) => {
    handle = task;
    await new Promise<void>((resolve) =>
      task.signal.addEventListener("abort", () => resolve()),
    );
  });
  return { id, handle };
}

const settled = async (promise: Promise<void>) => {
  let done = false;
  void promise.then(() => (done = true));
  await new Promise((resolve) => setImmediate(resolve));
  return done;
};

describe("HostTasks room", () => {
  it("holds a fast producer until the browser has read", async () => {
    const tasks = new HostTasks();
    const { id, handle } = start(tasks);
    expect(await settled(handle.room())).toBe(true);
    handle.emit({ kind: "entries" }, 2 * MB);
    const room = handle.room();
    expect(await settled(room)).toBe(false);

    const first = await tasks.poll("u", id, 0, 0);
    expect(first?.events).toHaveLength(1);
    expect(await settled(room)).toBe(false);
    const second = await tasks.poll("u", id, first!.cursor, 0);
    expect(second?.dropped).toBeFalsy();
    expect(await settled(room)).toBe(true);
    tasks.stop("u", id);
  });

  it("lets go when the task is stopped", async () => {
    const tasks = new HostTasks();
    const { id, handle } = start(tasks);
    handle.emit({ kind: "entries" }, 2 * MB);
    const room = handle.room();
    tasks.stop("u", id);
    expect(await settled(room)).toBe(true);
    expect(await settled(handle.room())).toBe(true);
  });
});

describe("HostTasks per user", () => {
  it("runs eight at once and stops the oldest for a ninth", async () => {
    const tasks = new HostTasks();
    const ids = Array.from({ length: 8 }, () => start(tasks).id);
    const running = () => ids.map((id) => tasks.sessionOf("u", id) === "s");
    expect(running()).toEqual(ids.map(() => true));
    start(tasks);
    expect(running()).toEqual(ids.map((_id, i) => i > 0));
    tasks.stopAll();
  });
});
