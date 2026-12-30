import { describe, expect, it, vi } from "vitest";
import Guacamole from "guacamole-common-js";
import {
  describeUploadError,
  downloadFile,
  listDirectory,
  uploadFileToClient,
} from "@/features/remote-desktop/guacamole-filesystem";

const t = (key: string) => `#${key}`;

describe("describeUploadError", () => {
  it("explains the server's refusal to open the target file as a drive-folder problem", () => {
    expect(describeUploadError(new Error("FAIL (CANNOT OPEN)"), t)).toBe(
      "#driveNotWritable",
    );
    expect(describeUploadError(new Error("FAIL (NO FS)"), t)).toBe(
      "#driveUnavailable",
    );
  });

  it("passes other messages through and falls back for unknown errors", () => {
    expect(describeUploadError(new Error("disk full"), t)).toBe("disk full");
    expect(describeUploadError(undefined, t)).toBe("#uploadFailed");
  });
});

describe("listDirectory", () => {
  it("rejects when a folder stream never ends", async () => {
    vi.useFakeTimers();
    const fs = {
      requestInputStream: (_p: string, cb: (s: unknown, m: string) => void) =>
        cb(
          { sendAck: () => {} },
          "application/vnd.glyptodon.guacamole.stream-index+json",
        ),
    };
    const done = listDirectory(fs as never, "/").catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(16000);
    expect(await done).toContain("Timed out");
    vi.useRealTimers();
  });
});

// Like the server: sends the next blob only after the stream is acknowledged.
function ackedStream(parts: string[]) {
  const left = [...parts];
  const stream = {
    onblob: null as null | ((data: string) => void),
    onend: null as null | (() => void),
    sendAck: () => {
      queueMicrotask(() => {
        const next = left.shift();
        if (next !== undefined) stream.onblob?.(btoa(next));
        else stream.onend?.();
      });
    },
  };
  return stream;
}

describe("reading from the server", () => {
  const index = "application/vnd.glyptodon.guacamole.stream-index+json";

  it("acknowledges a folder listing so every part arrives", async () => {
    const stream = ackedStream(['{"/a.txt":', '"text/plain"}']);
    const fs = {
      requestInputStream: (_p: string, cb: (s: unknown, m: string) => void) =>
        cb(stream, index),
    };
    const entries = await listDirectory(fs as never, "/");
    expect(entries.map((entry) => entry.name)).toEqual(["a.txt"]);
  });

  it("acknowledges a download so it starts", async () => {
    const stream = ackedStream(["hello"]);
    const fs = {
      requestInputStream: (_p: string, cb: (s: unknown, m: string) => void) =>
        cb(stream, "text/plain"),
    };
    const { blob, filename } = await downloadFile(fs as never, "/a.txt");
    expect(filename).toBe("a.txt");
    expect(blob.size).toBe(5);
  });
});

describe("uploading", () => {
  // Answers the open late and each block at once, as a real server can.
  function fakeUpload(opened = true) {
    const blocks: number[] = [];
    const answer = (ok: boolean) =>
      stream.onack?.({ isError: () => !ok } as Guacamole.Status);
    const stream = {
      sendBlob(data: string) {
        blocks.push(atob(data).length);
        setTimeout(() => answer(true));
      },
      sendEnd: vi.fn(),
    } as unknown as Guacamole.OutputStream;
    const client = {
      createFileStream: () => {
        setTimeout(() => answer(opened), 20);
        return stream;
      },
    } as unknown as Parameters<typeof uploadFileToClient>[0];
    return { client, stream, blocks };
  }

  it("sends the whole file in big blocks once the server opened it", async () => {
    const usual = Guacamole.ArrayBufferWriter.DEFAULT_BLOB_LENGTH;
    const { client, stream, blocks } = fakeUpload();

    await uploadFileToClient(client, new File(["x".repeat(100_000)], "big"));

    expect(blocks).toEqual([65536, 34464]);
    expect(stream.sendEnd).toHaveBeenCalledOnce();
    expect(Guacamole.ArrayBufferWriter.DEFAULT_BLOB_LENGTH).toBe(usual);
  });

  it("sends nothing when the server refuses the file", async () => {
    const { client, blocks } = fakeUpload(false);
    await expect(
      uploadFileToClient(client, new File(["x"], "no")),
    ).rejects.toThrow("refused");
    expect(blocks).toEqual([]);
  });
});
