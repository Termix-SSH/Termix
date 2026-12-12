import { describe, expect, it, vi } from "vitest";
import {
  pickSshAddress,
  resolveHostForSshConnect,
} from "../../../features/ssh-terminal/helpers.js";

describe("resolveHostForSshConnect", () => {
  it("prefers IPv4 over IPv6", async () => {
    const lookup = vi.fn().mockResolvedValue([
      { address: "fe80::1", family: 6 },
      { address: "192.168.1.20", family: 4 },
    ]);
    const result = await resolveHostForSshConnect("nas", undefined, lookup);
    expect(result.host).toBe("192.168.1.20");
  });

  it("prefers IPv6 when configured", async () => {
    const lookup = vi.fn().mockResolvedValue([
      { address: "192.168.1.20", family: 4 },
      { address: "2001:db8::5", family: 6 },
    ]);
    const result = await resolveHostForSshConnect("nas", "prefer-ipv6", lookup);
    expect(result.host).toBe("2001:db8::5");
  });

  it("uses the available family when the preferred family is absent", () => {
    expect(
      pickSshAddress({ address: "192.168.1.20", family: 4 }, "prefer-ipv6"),
    ).toBe("192.168.1.20");
  });

  it("rejects the wrong family when an exact family is required", async () => {
    const lookup = vi
      .fn()
      .mockResolvedValue([{ address: "192.168.1.20", family: 4 }]);
    await expect(
      resolveHostForSshConnect("nas", "ipv6", lookup),
    ).rejects.toMatchObject({ code: "ENOTFOUND" });
  });

  it("keeps an IPv6-only answer", () => {
    expect(pickSshAddress({ address: "2001:db8::5", family: 6 })).toBe(
      "2001:db8::5",
    );
  });
});
