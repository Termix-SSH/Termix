import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { verifySftpFileIntegrity } from "../../../features/file-manager/transfer-integrity.js";

type SFTPWrapper = import("ssh2").SFTPWrapper;

// Built like ssh2's read stream, whose handle close fails when the session ends first.
function fakeSftp(files: Record<string, string>, closeFails = false) {
  return {
    createReadStream(path: string) {
      const stream = new Readable({
        emitClose: false,
        autoDestroy: false,
        read() {
          this.push(Buffer.from(files[path] ?? ""));
          this.push(null);
        },
        destroy(_err, cb) {
          if (closeFails) {
            setTimeout(() => cb(new Error("No response from server")), 5);
            return;
          }
          cb(null);
        },
      });
      stream.on("end", () => stream.destroy());
      return stream;
    },
  } as unknown as SFTPWrapper;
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
