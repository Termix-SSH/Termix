import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { sftpProxy } from "../../../../plugins/sandbox/child/sftp-proxy.js";
import { StreamPort } from "../../../../plugins/sandbox/rpc.js";

function endpoint(answer: (method: string, args: unknown[]) => unknown) {
  return {
    call: vi.fn(async (method: string, args: unknown[]) =>
      answer(method, args),
    ),
    notify: vi.fn(),
    openStream: vi.fn(),
  };
}

describe("sftpProxy", () => {
  it("is an EventEmitter a plugin can listen on, like ssh2's SFTPWrapper", () => {
    const sftp = sftpProxy(
      "s1",
      endpoint(() => null),
    );
    expect(sftp).toBeInstanceOf(EventEmitter);
    expect(() => sftp.on("error", () => {})).not.toThrow();
  });

  it("sends calls to core and hands back stats as ssh2 does", async () => {
    const core = endpoint(() => ({
      size: 3,
      $stats: { dir: false, file: true, link: false },
    }));
    const sftp = sftpProxy("s1", core);
    const stats = await new Promise<{ size: number; isFile: () => boolean }>(
      (resolve, reject) =>
        sftp.stat("/etc/hosts", (error: unknown, value: unknown) =>
          error ? reject(error) : resolve(value as never),
        ),
    );
    expect(core.call).toHaveBeenCalledWith("sftp.call", [
      "s1",
      "stat",
      ["/etc/hosts"],
    ]);
    expect(stats.size).toBe(3);
    expect(stats.isFile()).toBe(true);
  });

  it("closes once, when it ends or when its connection closes", () => {
    const connection = new EventEmitter();
    const core = endpoint(() => null);
    const sftp = sftpProxy("s1", core, connection);
    const closed = vi.fn();
    sftp.on("close", closed);

    connection.emit("close");
    sftp.end();
    expect(closed).toHaveBeenCalledOnce();
    expect(core.notify).toHaveBeenCalledWith("sftp.end", ["s1"]);
    expect(connection.listenerCount("close")).toBe(0);
  });

  it("reads into the caller's buffer and preserves bytes outside the reply", async () => {
    const core = endpoint(() => Buffer.from("ok"));
    const sftp = sftpProxy("s1", core);
    const handle = Buffer.from("handle");
    const buffer = Buffer.from("-----");
    const count = await new Promise<number>((resolve, reject) => {
      sftp.read(handle, buffer, 1, 3, 512, (error: unknown, size: number) =>
        error ? reject(error) : resolve(size),
      );
    });
    expect(core.call).toHaveBeenCalledWith("sftp.call", [
      "s1",
      "read",
      [handle, 3, 512],
    ]);
    expect(count).toBe(2);
    expect(buffer.toString()).toBe("-ok--");
  });

  it("sends only the requested part of a shared SFTP write buffer", async () => {
    const core = endpoint(() => undefined);
    const sftp = sftpProxy("s1", core);
    const handle = Buffer.from("handle");
    const buffer = Buffer.from("--ok--");
    await new Promise<void>((resolve, reject) => {
      sftp.write(handle, buffer, 2, 2, 512, (error: unknown) =>
        error ? reject(error) : resolve(),
      );
    });
    expect(core.call).toHaveBeenCalledWith("sftp.call", [
      "s1",
      "write",
      [handle, Buffer.from("ok"), 512],
    ]);
  });

  it("closes an SFTP read port if the reader closes before the reply", async () => {
    const port = new StreamPort("h1", vi.fn());
    const sftp = sftpProxy(
      "s1",
      endpoint(() => port),
    );
    const read = sftp.createReadStream("/file") as NodeJS.ReadableStream & {
      destroy(): void;
    };
    read.destroy();
    await vi.waitFor(() => expect(port.destroyed).toBe(true));
  });
});
