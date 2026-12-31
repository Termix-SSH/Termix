import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { verifySftpFileIntegrity } from "../../../features/file-manager/transfer-integrity.js";

type SFTPWrapper = import("ssh2").SFTPWrapper;

// A far host: each read answers later, and closing the handle can fail when the
// session ends first.
function fakeSftp(files: Record<string, string>, closeFails = false) {
  const state = { inFlight: 0, peak: 0 };
  const data = (path: string) => Buffer.from(files[path] ?? "");
  const sftp = {
    stat(path: string, done: (err: null, stats: { size: number }) => void) {
      done(null, { size: data(path).length });
    },
    open(
      path: string,
      _flags: unknown,
      _mode: unknown,
      done: (err: null, handle: Buffer) => void,
    ) {
      done(null, Buffer.from(path));
    },
    read(
      handle: Buffer,
      buffer: Buffer,
      offset: number,
      length: number,
      position: number,
      done: (err: null, bytes: number) => void,
    ) {
      state.peak = Math.max(state.peak, ++state.inFlight);
      setTimeout(() => {
        state.inFlight--;
        const file = data(handle.toString());
        done(null, file.copy(buffer, offset, position, position + length));
      }, 1);
    },
    close(_handle: Buffer, done: (err: Error | null) => void) {
      done(closeFails ? new Error("No response from server") : null);
    },
    createReadStream(path: string) {
      return Readable.from([data(path)]);
    },
  } as unknown as SFTPWrapper;
  return Object.assign(sftp, { state });
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

describe("verifySftpFileIntegrity", () => {
  it("returns the digest when both sides match", async () => {
    const result = await verifySftpFileIntegrity(
      fakeSftp({ "/a": "same" }),
      fakeSftp({ "/b": "same" }),
      "/a",
      "/b",
    );
    expect(result).toEqual({ algorithm: "sha256", digest: sha("same") });
  });

  it("asks for many parts at once, so a far host is not slow", async () => {
    const big = "x".repeat(1024 * 1024);
    const source = fakeSftp({ "/a": big });
    const dest = fakeSftp({ "/b": big });
    await verifySftpFileIntegrity(source, dest, "/a", "/b");
    expect(source.state.peak).toBeGreaterThan(16);
    expect(dest.state.peak).toBeGreaterThan(16);
  });

  it("reads to the end of a file that says it is empty", async () => {
    const proc = fakeSftp({ "/a": "live" });
    proc.stat = ((_path: string, done: (e: null, s: object) => void) =>
      done(null, { size: 0 })) as unknown as SFTPWrapper["stat"];
    const result = await verifySftpFileIntegrity(proc, proc, "/a", "/a");
    expect(result.digest).toBe(sha("live"));
  });

  it("fails when the copies differ", async () => {
    await expect(
      verifySftpFileIntegrity(
        fakeSftp({ "/a": "one" }),
        fakeSftp({ "/b": "two" }),
        "/a",
        "/b",
      ),
    ).rejects.toThrow("SHA-256 verification failed for /a");
  });

  it("stops when the transfer is cancelled", async () => {
    await expect(
      verifySftpFileIntegrity(
        fakeSftp({ "/a": "x" }),
        fakeSftp({ "/b": "x" }),
        "/a",
        "/b",
        () => true,
        () => new Error("cancelled"),
      ),
    ).rejects.toThrow("cancelled");
  });

  it("ignores a handle close that fails after the hash is done", async () => {
    const errors: unknown[] = [];
    const onError = (err: unknown) => errors.push(err);
    process.on("uncaughtException", onError);
    try {
      const result = await verifySftpFileIntegrity(
        fakeSftp({ "/a": "data" }, true),
        fakeSftp({ "/b": "data" }, true),
        "/a",
        "/b",
      );
      expect(result.digest).toBe(sha("data"));
      await new Promise((resolve) => setTimeout(resolve, 30));
    } finally {
      process.off("uncaughtException", onError);
    }
    expect(errors).toEqual([]);
  });
});
