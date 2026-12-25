import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ChannelOpenSerializer,
  shellFolder,
  type SSHSession,
} from "../../../features/file-manager/session.js";

let root: string;

/** SFTP says the login is at /home, the shell runs for real somewhere else. */
function synology(): SSHSession {
  const exec = (
    command: string,
    done: (err: null, channel: unknown) => void,
  ) => {
    const channel = Object.assign(new EventEmitter(), {
      stderr: new PassThrough(),
      close: () => {},
    });
    done(null, channel);
    execFile(
      "sh",
      ["-c", command],
      { env: { ...process.env, HOME: path.join(root, "homes", "luke") } },
      (error, stdout) => {
        channel.emit("data", Buffer.from(stdout));
        channel.emit("close", error ? 1 : 0);
      },
    );
  };
  const realpath = (_path: string, done: (err: null, path: string) => void) =>
    done(null, "/home");
  return {
    client: { exec },
    sftp: { realpath },
    isConnected: true,
    channelOpener: new ChannelOpenSerializer(),
  } as unknown as SSHSession;
}

describe.skipIf(process.platform === "win32")("shellFolder", () => {
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "fm-volume-"));
    fs.mkdirSync(path.join(root, "volume2", "it's shared", "data"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, "volume1"));
    fs.mkdirSync(path.join(root, "homes", "luke", "docs"), { recursive: true });
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const find = (folder: string) =>
    shellFolder(synology(), folder, path.join(root, "volume*"));

  it("finds the volume a shared folder is on", async () => {
    expect(await find("/it's shared/data")).toBe(
      path.join(root, "volume2", "it's shared", "data"),
    );
  });

  it("finds the login's home", async () => {
    expect(await find("/home/docs")).toBe(
      path.join(root, "homes", "luke", "docs"),
    );
  });

  it("keeps a path it cannot place", async () => {
    expect(await find("/nowhere")).toBe("/nowhere");
    expect(await find("/$(touch x)")).toBe("/$(touch x)");
    expect(await find("/C:/Users")).toBe("/C:/Users");
  });
});
