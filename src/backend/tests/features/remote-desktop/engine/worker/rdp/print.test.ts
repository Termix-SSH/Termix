import { describe, expect, it, vi } from "vitest";
import type { FileSource } from "../../../../../../features/remote-desktop/engine/worker/outgoing.js";
import {
  PrintSpool,
  printFile,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/print.js";

function setup(limit?: number) {
  const send = vi.fn((_name: string, _type: string, _source: FileSource) => {});
  const dropped = vi.fn();
  return { send, dropped, spool: new PrintSpool(send, dropped, limit) };
}

describe("PrintSpool", () => {
  it("names a print job by its content", () => {
    expect(printFile(Buffer.from("%PDF-1.7")).mimetype).toBe("application/pdf");
    expect(printFile(Buffer.from("%!PS")).name).toMatch(/\.ps$/);
    expect(printFile(Buffer.from("PK\x03\x04")).name).toMatch(/\.xps$/);
  });

  it("hands over a job once it is whole, each on its own", async () => {
    const { spool, send } = setup();
    expect(spool.write(1, Buffer.from("%PDF"))).toBe(true);
    expect(spool.write(2, Buffer.from("%!PS"))).toBe(true);
    expect(spool.write(1, Buffer.from("-1.7"))).toBe(true);
    expect(send).not.toHaveBeenCalled();
    spool.close(1, true);
    const [name, type, source] = send.mock.calls[0];
    expect(name).toMatch(/\.pdf$/);
    expect(type).toBe("application/pdf");
    expect(source.size).toBe(8);
    expect((await source.read(0, 100))?.toString()).toBe("%PDF-1.7");
    source.close?.();
    spool.reset();
    expect(send).toHaveBeenCalledOnce();
  });

  it("drops a job that was cut off or is empty", () => {
    const { spool, send } = setup();
    spool.write(1, Buffer.from("%PDF"));
    spool.close(1, false);
    spool.write(2, Buffer.alloc(0));
    spool.close(2, true);
    spool.close(3, true);
    expect(send).not.toHaveBeenCalled();
  });

  it("counts every open job against the limit", () => {
    const { spool, send, dropped } = setup(10);
    expect(spool.write(1, Buffer.alloc(6))).toBe(true);
    expect(spool.write(2, Buffer.alloc(6))).toBe(false);
    expect(dropped).toHaveBeenCalledWith("too large");
    expect(spool.write(1, Buffer.alloc(4))).toBe(true);
    spool.close(1, true);
    expect(send).toHaveBeenCalledOnce();
    send.mock.calls[0][2].close?.();
  });
});
