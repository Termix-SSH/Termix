import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  decodeWriteContent,
  restoreModeIfChanged,
  writeOverShell,
} from "../../../features/file-manager/write-content.js";
import type { SSHSession } from "../../../features/file-manager/session.js";

const { execChannel } = vi.hoisted(() => ({ execChannel: vi.fn() }));
vi.mock("../../../features/file-manager/session.js", () => ({
  execChannel,
  execWithSudo: vi.fn(),
  getSessionSftp: vi.fn(),
}));

describe("decodeWriteContent", () => {
  it("keeps text that happens to be valid base64", () => {
    expect(decodeWriteContent("test").toString("utf8")).toBe("test");
    expect(decodeWriteContent("abcd1234").toString("utf8")).toBe("abcd1234");
  });

  it("decodes base64 only when asked", () => {
    const encoded = Buffer.from("local x = 1\n").toString("base64");
    expect(decodeWriteContent(encoded, "base64").toString("utf8")).toBe(
      "local x = 1\n",
    );
  });

  it("passes buffers through", () => {
    const buffer = Buffer.from([0, 1, 2]);
    expect(decodeWriteContent(buffer)).toBe(buffer);
  });
});

describe("restoreModeIfChanged", () => {
  const sftp = (mode: number) => ({
    stat: vi.fn((_p: string, cb: (e: null, s: { mode: number }) => void) =>
      cb(null, { mode: 0o100000 | mode }),
    ),
    chmod: vi.fn((_p: string, _m: number, cb: (e?: Error) => void) => cb()),
  });

  it("leaves a file whose mode did not change alone", async () => {
    const fake = sftp(0o666);
    await restoreModeIfChanged(fake as never, "/f", 0o666);
    expect(fake.chmod).not.toHaveBeenCalled();
  });

  it("puts a changed mode back", async () => {
    const fake = sftp(0o644);
    await restoreModeIfChanged(fake as never, "/f", 0o755);
    expect(fake.chmod).toHaveBeenCalledWith("/f", 0o755, expect.any(Function));
  });
});

describe("writeOverShell", () => {
  it("sends a big file through stdin, never the command line", async () => {
    const content = Buffer.alloc(3 * 1024 * 1024, 7);
    const stream = Object.assign(new EventEmitter(), {
      stderr: new EventEmitter(),
      close: vi.fn(),
      end: vi.fn(() => {
        stream.emit("data", Buffer.from("SUCCESS\n"));
        stream.emit("close", 0);
      }),
    });
    execChannel.mockImplementation((_session, _command, done) =>
      done(undefined, stream),
    );
    const result = await writeOverShell({} as SSHSession, "/tmp/it's", content);
    expect(result.written).toBe(true);
    expect(stream.end).toHaveBeenCalledWith(content);
    expect(execChannel.mock.calls[0][1].length).toBeLessThan(200);
  });
});
