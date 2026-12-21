import { describe, expect, it, vi } from "vitest";
import {
  decodeWriteContent,
  restoreModeIfChanged,
} from "../../../features/file-manager/content-routes.js";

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

  it("leaves a file whose mode did not change alone", () => {
    const fake = sftp(0o666);
    const done = vi.fn();
    restoreModeIfChanged(fake as never, "/f", 0o666, done);
    expect(fake.chmod).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith();
  });

  it("puts a changed mode back", () => {
    const fake = sftp(0o644);
    const done = vi.fn();
    restoreModeIfChanged(fake as never, "/f", 0o755, done);
    expect(fake.chmod).toHaveBeenCalledWith("/f", 0o755, expect.any(Function));
    expect(done).toHaveBeenCalled();
  });
});
