import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertSocketsSupported,
  listenSocketPath,
  lockListenSocket,
  prepareListenSocket,
  socketFolder,
} from "../../../features/tunnels/c2s-local/socket-path.js";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "s-"));
});
afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const listen = (file: string) =>
  new Promise<net.Server>((resolve) => {
    const server = net.createServer((socket) => socket.end());
    server.listen(file, () => resolve(server));
  });

describe.skipIf(process.platform === "win32")("this computer's sockets", () => {
  it("stay inside their folder", () => {
    expect(listenSocketPath("docker.sock", folder)).toBe(
      path.join(folder, "docker.sock"),
    );
    expect(listenSocketPath(`${folder}/a.sock`, folder)).toBe(
      `${folder}/a.sock`,
    );
    for (const bad of ["../x.sock", "/var/run/docker.sock", folder, "."]) {
      expect(() => listenSocketPath(bad, folder)).toThrow("must be inside");
    }
    expect(() => listenSocketPath("a".repeat(200), folder)).toThrow("too long");
    expect(socketFolder().endsWith(path.join(".termix", "sockets"))).toBe(true);
  });

  it("are not offered on Windows", () => {
    expect(() => assertSocketsSupported("win32")).toThrow("Linux or macOS");
  });

  it("clear a stale socket and keep a live one", async () => {
    const file = path.join(folder, "x.sock");
    await prepareListenSocket(file);

    const live = await listen(file);
    await expect(prepareListenSocket(file)).rejects.toThrow("already in use");
    await lockListenSocket(file);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    await new Promise((done) => live.close(done));

    // A run that died leaves the file behind.
    const { spawnSync } = await import("node:child_process");
    spawnSync(process.execPath, [
      "-e",
      `require("net").createServer().listen(${JSON.stringify(file)}, () => process.kill(process.pid, "SIGKILL"))`,
    ]);
    expect((await stat(file)).isSocket()).toBe(true);
    await prepareListenSocket(file);
    await expect(stat(file)).rejects.toThrow("ENOENT");
  });

  it("never remove a plain file", async () => {
    const file = path.join(folder, "notes");
    await writeFile(file, "keep");
    await expect(prepareListenSocket(file)).rejects.toThrow("not a socket");
    expect((await stat(file)).size).toBe(4);
  });
});
