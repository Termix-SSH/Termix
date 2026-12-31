import { describe, expect, it, vi } from "vitest";
import {
  isRetriableDnsError,
  orderSshAddresses,
  resolveHostForSshConnect,
  shouldResolveBeforeSshConnect,
} from "../../hosts/ssh-dns.js";

describe("SSH DNS resolution", () => {
  it("retries transient EAI_AGAIN errors before returning an address", async () => {
    const lookup = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error("try again"), { code: "EAI_AGAIN" }),
      )
      .mockResolvedValueOnce({ address: "10.0.0.5", family: 4 });
    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(
      resolveHostForSshConnect("alp", undefined, lookup, [10], wait),
    ).resolves.toEqual({
      addresses: ["10.0.0.5"],
      attempts: 2,
    });
    expect(wait).toHaveBeenCalledWith(10);
  });

  it("does not retry permanent DNS failures", async () => {
    const error = Object.assign(new Error("not found"), { code: "ENOTFOUND" });
    const lookup = vi.fn().mockRejectedValue(error);
    const wait = vi.fn().mockResolvedValue(undefined);

    await expect(
      resolveHostForSshConnect("missing", undefined, lookup, [10], wait),
    ).rejects.toBe(error);
    expect(wait).not.toHaveBeenCalled();
  });

  it("skips DNS lookup for literal IP addresses", async () => {
    const lookup = vi.fn();

    await expect(
      resolveHostForSshConnect("192.0.2.1", undefined, lookup),
    ).resolves.toEqual({
      addresses: ["192.0.2.1"],
      attempts: 0,
    });
    expect(lookup).not.toHaveBeenCalled();
  });

  it("detects retryable DNS errors by code or message", () => {
    expect(isRetriableDnsError({ code: "EAI_AGAIN" })).toBe(true);
    expect(isRetriableDnsError(new Error("getaddrinfo EAI_AGAIN alp"))).toBe(
      true,
    );
    expect(isRetriableDnsError({ code: "ENOTFOUND" })).toBe(false);
  });

  it("only pre-resolves hostnames", () => {
    expect(shouldResolveBeforeSshConnect("alp")).toBe(true);
    expect(shouldResolveBeforeSshConnect("127.0.0.1")).toBe(false);
    expect(shouldResolveBeforeSshConnect("[2001:db8::1]")).toBe(false);
  });

  it("puts the IPv4 address first when a name has both", async () => {
    const lookup = vi.fn().mockResolvedValue([
      { address: "::1", family: 6 },
      { address: "10.0.0.7", family: 4 },
    ]);

    await expect(
      resolveHostForSshConnect("box", undefined, lookup),
    ).resolves.toEqual({
      addresses: ["10.0.0.7", "::1"],
      attempts: 1,
    });
    expect(lookup).toHaveBeenCalledWith("box", { all: true });
  });

  it("uses IPv6 when that is all there is", () => {
    expect(orderSshAddresses({ address: "2001:db8::2", family: 6 })).toEqual([
      "2001:db8::2",
    ]);
    expect(() => orderSshAddresses([])).toThrow();
  });

  it("follows the host's IP family choice (#2040)", () => {
    const v4 = { address: "203.0.113.9", family: 4 };
    const v6 = { address: "2001:db8::9", family: 6 };
    const both = [v4, v6];
    expect(orderSshAddresses(both, "prefer-ipv6")).toEqual([
      v6.address,
      v4.address,
    ]);
    expect(orderSshAddresses(both, "ipv6")).toEqual([v6.address]);
    expect(orderSshAddresses(both, "ipv4")).toEqual([v4.address]);
    expect(orderSshAddresses([v4], "prefer-ipv6")).toEqual([v4.address]);
    expect(() => orderSshAddresses([v4], "ipv6")).toThrow("No address found");
    expect(() => orderSshAddresses([v6], "ipv4")).toThrow("No address found");
  });
});
