import { describe, expect, it, vi } from "vitest";
import {
  isRefusedAddress,
  typedAddress,
  typedAddressAllowed,
} from "../../hosts/typed-address.js";

describe("typed quick connect addresses", () => {
  it("refuses loopback, unspecified and link-local addresses", () => {
    for (const address of [
      "127.0.0.1",
      "127.5.0.1",
      "0.0.0.0",
      "169.254.169.254",
      "::1",
      "::",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::127.0.0.1",
      "64:ff9b::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "fd00:ec2::254",
      "100.100.100.200",
      "not-an-ip",
    ]) {
      expect(isRefusedAddress(address), address).toBe(true);
    }
  });

  it("allows LAN and public addresses", () => {
    for (const address of [
      "10.0.0.9",
      "192.168.1.20",
      "100.78.68.100",
      "8.8.8.8",
      "fd00::5",
    ]) {
      expect(isRefusedAddress(address), address).toBe(false);
    }
  });

  it("checks every address a name resolves to", async () => {
    const lookup = vi.fn(async () => [
      { address: "10.0.0.9" },
      { address: "127.0.0.1" },
    ]);
    expect(await typedAddressAllowed("rebind.example", lookup)).toBe(false);
    lookup.mockResolvedValueOnce([{ address: "10.0.0.9" }]);
    expect(await typedAddressAllowed("pc.lan", lookup)).toBe(true);
  });

  it("gives the one address to dial", async () => {
    const lookup = vi.fn(async () => [
      { address: "10.0.0.9" },
      { address: "10.0.0.10" },
    ]);
    expect(await typedAddress("pc.lan", lookup)).toBe("10.0.0.9");
    expect(await typedAddress("[fd00::5]", lookup)).toBe("fd00::5");
    expect(await typedAddress("127.0.0.1", lookup)).toBeNull();
  });

  it("refuses localhost names, empty input and names that do not resolve", async () => {
    const lookup = vi.fn(async () => {
      throw new Error("ENOTFOUND");
    });
    expect(await typedAddressAllowed("localhost", lookup)).toBe(false);
    expect(await typedAddressAllowed("app.localhost", lookup)).toBe(false);
    expect(await typedAddressAllowed("  ", lookup)).toBe(false);
    expect(await typedAddressAllowed("missing.example", lookup)).toBe(false);
    expect(await typedAddressAllowed("[::1]", lookup)).toBe(false);
  });
});
