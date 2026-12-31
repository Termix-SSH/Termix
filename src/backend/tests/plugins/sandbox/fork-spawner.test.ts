/** What happens to core when the process object of a plugin reports errors. */
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";

const fork = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  fork,
}));

const { getSpawner, setSpawner } =
  await import("../../../plugins/sandbox/spawn.js");

afterEach(() => setSpawner(null));

function fakeChild() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    send: vi.fn(),
    kill: vi.fn(),
  });
}

const request = {
  pluginId: "docker",
  runtimePath: "/rt.js",
  execArgv: [],
  env: {},
  dataDir: path.join(os.tmpdir(), "tmx-fork-spawner"),
  firewall: "deny" as const,
};

it("reports a process that can't start", async () => {
  const child = fakeChild();
  fork.mockReturnValue(child);
  const starting = getSpawner().spawn(request);
  child.emit("error", new Error("EAGAIN"));
  await expect(starting).rejects.toThrow("EAGAIN");
});

it("keeps core up when a running process reports errors", async () => {
  const child = fakeChild();
  fork.mockReturnValue(child);
  const starting = getSpawner().spawn(request);
  child.emit("spawn");
  await starting;
  // An error event nobody listens to would throw here.
  child.emit("error", new Error("kill EPERM"));
  child.emit("error", new Error("write EPIPE"));
});
