import { duplexPair, type Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { handleSocks5Connect } from "../../../features/tunnels/socks5-relay.js";

function client() {
  const [inbound, outside] = duplexPair();
  const got: Buffer[] = [];
  outside.on("data", (chunk: Buffer) => got.push(chunk));
  const all = () => Buffer.concat(got);
  return { inbound, outside, all };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const connectTo = (type: number, address: number[], port = 80) =>
  Buffer.from([0x05, 0x01, 0x00, type, ...address, port >> 8, port & 0xff]);

describe("SOCKS5 connect", () => {
  it("connects to an IPv4 address and pipes both ways", async () => {
    const { inbound, outside, all } = client();
    const [target, far] = duplexPair();
    const seen: Buffer[] = [];
    far.on("data", (chunk: Buffer) => seen.push(chunk));
    const open = vi.fn(async () => target as Duplex);
    handleSocks5Connect(inbound, open, "t1");

    outside.write(Buffer.from([0x05]));
    await tick();
    outside.write(Buffer.from([0x01, 0x00]));
    await tick();
    expect([...all()]).toEqual([0x05, 0x00]);
    outside.write(
      Buffer.concat([connectTo(0x01, [10, 0, 0, 1], 8080), Buffer.from("hi")]),
    );
    await tick();
    expect(open).toHaveBeenCalledWith("10.0.0.1", 8080);
    expect(all().subarray(2, 4)).toEqual(Buffer.from([0x05, 0x00]));
    expect(Buffer.concat(seen).toString()).toBe("hi");
    far.write("back");
    await tick();
    expect(all().subarray(12).toString()).toBe("back");
  });

  it("reads domain and IPv6 addresses", async () => {
    const domain = client();
    const open = vi.fn(async () => duplexPair()[0] as Duplex);
    handleSocks5Connect(domain.inbound, open, "t2");
    const name = [...Buffer.from("example.com")];
    domain.outside.write(Buffer.from([0x05, 0x01, 0x00]));
    domain.outside.write(connectTo(0x03, [name.length, ...name], 443));
    await tick();
    expect(open).toHaveBeenLastCalledWith("example.com", 443);

    const six = client();
    handleSocks5Connect(six.inbound, open, "t3");
    six.outside.write(Buffer.from([0x05, 0x01, 0x00]));
    six.outside.write(
      connectTo(0x04, [0x20, 0x01, 0x0d, 0xb8, ...Array(11).fill(0), 1], 22),
    );
    await tick();
    expect(open).toHaveBeenLastCalledWith("2001:db8:0:0:0:0:0:1", 22);
  });

  it("refuses a wrong version and waits for short requests", async () => {
    const bad = client();
    const open = vi.fn();
    handleSocks5Connect(bad.inbound, open, "t4");
    bad.outside.write(Buffer.from([0x04, 0x01]));
    await tick();
    expect(bad.all()[1]).toBe(0x01);
    expect(bad.inbound.destroyed).toBe(true);

    for (const request of [
      Buffer.from([0x05, 0x02, 0x00, 0x01, 1, 2]),
      Buffer.from([0x05, 0x01, 0x00, 0x03, 20, 1, 2, 3]),
      Buffer.from([0x05, 0x01, 0x00, 0x04, 1, 2, 3, 4]),
      Buffer.from([0x05, 0x01, 0x00, 0x09, 1, 2, 3, 4]),
    ]) {
      const c = client();
      handleSocks5Connect(c.inbound, open, "t5");
      c.outside.write(Buffer.from([0x05, 0x01, 0x00]));
      c.outside.write(request);
      await tick();
      expect(c.inbound.destroyed).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
  });

  it("answers host unreachable when the outbound side fails", async () => {
    const c = client();
    const log = { warn: vi.fn() };
    handleSocks5Connect(
      c.inbound,
      async () => {
        throw new Error("refused");
      },
      "t6",
      log as never,
    );
    c.outside.write(Buffer.from([0x05, 0x01, 0x00]));
    c.outside.write(connectTo(0x01, [127, 0, 0, 1]));
    await tick();
    expect(c.all()[3]).toBe(0x05);
    expect(c.inbound.destroyed).toBe(true);
    expect(log.warn.mock.calls[0][0]).toContain("refused");

    const quiet = client();
    handleSocks5Connect(quiet.inbound, () => Promise.reject("plain"), "t7");
    quiet.outside.write(Buffer.from([0x05, 0x01, 0x00]));
    quiet.outside.write(connectTo(0x01, [127, 0, 0, 1]));
    await tick();
    expect(quiet.inbound.destroyed).toBe(true);
  });
});
