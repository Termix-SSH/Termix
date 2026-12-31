import { describe, expect, it } from "vitest";
import { scanRefusal } from "../../../hosts/net-guard.js";
import {
  localSubnets,
  rangeAddresses,
  ScanRefused,
  scanPorts,
} from "../../../hosts/scan/targets.js";
import { SYSTEM_ROLE_DEFAULTS } from "../../../rbac/permission-catalog.js";

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof ScanRefused) return error.code;
    throw error;
  }
  return null;
};

describe("scan ranges", () => {
  it("reads a CIDR, a short range, a full range and one address", () => {
    expect(rangeAddresses("192.168.1.5/30", false)).toEqual([
      "192.168.1.5",
      "192.168.1.6",
    ]);
    expect(rangeAddresses("10.0.0.9-11", false)).toEqual([
      "10.0.0.9",
      "10.0.0.10",
      "10.0.0.11",
    ]);
    expect(rangeAddresses("10.0.0.255-10.0.1.0", false)).toHaveLength(2);
    expect(rangeAddresses(" 100.64.1.1 ", false)).toEqual(["100.64.1.1"]);
    expect(rangeAddresses("172.16.0.0/20", false)).toHaveLength(4094);
  });

  it.each([
    ["192.168.0.0/19", "tooLarge"],
    ["10.0.0.0/8", "tooLarge"],
    ["0.0.0.0/0", "tooLarge"],
    ["10.0.0.1-10.0.255.1", "tooLarge"],
    ["127.0.0.1", "blockedRange"],
    ["127.1.2.0/24", "blockedRange"],
    ["169.254.169.254", "blockedRange"],
    ["0.0.0.0", "blockedRange"],
    ["224.0.0.1", "blockedRange"],
    ["255.255.255.255", "blockedRange"],
    ["100.100.100.200", "blockedRange"],
    ["8.8.8.8", "publicRange"],
    ["192.168.1.250-192.169.0.1", "tooLarge"],
    ["9.255.255.250-10.0.0.3", "publicRange"],
    ["::1", "ipv4Only"],
    ["::ffff:127.0.0.1", "ipv4Only"],
    ["::ffff:192.168.1.1/120", "ipv4Only"],
    ["fd00:ec2::254", "ipv4Only"],
    ["localhost", "invalidRange"],
    ["metadata.google.internal", "invalidRange"],
    ["127.0.0.1.nip.io", "invalidRange"],
    ["2130706433", "invalidRange"],
    ["0x7f.0.0.1", "invalidRange"],
    ["0177.0.0.1", "invalidRange"],
    ["127.1", "invalidRange"],
    ["10.0.0.5-4", "invalidRange"],
    ["10.0.0.1/33", "invalidRange"],
    ["10.0.0.1,127.0.0.1", "invalidRange"],
    ["10.0.0.1-2-3", "invalidRange"],
  ])("refuses %s", (range, expected) => {
    expect(code(() => rangeAddresses(range, false))).toBe(expected);
  });

  it("refuses ranges that hide a blocked address", () => {
    for (const range of ["::ffff:127.0.0.1", "10.0.0.0/8", "localhost"]) {
      expect(code(() => rangeAddresses(range, true))).not.toBeNull();
    }
  });

  it("allows public ranges with the setting, never the blocked ones", () => {
    expect(rangeAddresses("203.0.113.7", true)).toEqual(["203.0.113.7"]);
    for (const range of ["127.0.0.1", "169.254.1.1", "100.100.100.200"]) {
      expect(code(() => rangeAddresses(range, true))).toBe("blockedRange");
    }
  });

  it("leaves a metadata address out of an allowed range", () => {
    const found = rangeAddresses("100.100.100.198-202", false);
    expect(found).not.toContain("100.100.100.200");
    expect(found).toHaveLength(4);
  });

  it("refuses anything that is not a plain IPv4 literal at the guard", () => {
    expect(scanRefusal("::ffff:10.0.0.1", true)).toBe("notIpv4");
    expect(scanRefusal("example.com", true)).toBe("notIpv4");
    expect(scanRefusal("10.0.0.1", false)).toBeNull();
  });

  it("takes a few real ports only", () => {
    expect(scanPorts(undefined)).toEqual([22, 3389, 5900]);
    expect(scanPorts([2222, 22, 22])).toEqual([22, 2222]);
    for (const bad of [[], [0], [65536], [1.5], ["22"], "22"]) {
      expect(code(() => scanPorts(bad))).toBe("invalidPorts");
    }
    const many = Array.from({ length: 17 }, (_, index) => index + 1);
    expect(code(() => scanPorts(many))).toBe("invalidPorts");
  });

  it("suggests the private networks it is on", () => {
    const address = (value: string, cidr: string, internal = false) => ({
      address: value,
      cidr,
      internal,
      family: "IPv4" as const,
      netmask: "",
      mac: "",
    });
    expect(
      localSubnets({
        lo: [address("127.0.0.1", "127.0.0.1/8", true)],
        eth0: [address("192.168.1.20", "192.168.1.20/24")],
        docker0: [address("172.17.0.1", "172.17.0.1/16")],
        tailscale0: [address("100.100.1.1", "100.100.1.1/32")],
        wan: [address("203.0.113.5", "203.0.113.5/24")],
      }),
    ).toEqual(["192.168.1.0/24", "172.17.0.0/24"]);
  });

  it("is not part of what a regular user gets", () => {
    const granted: readonly string[] = SYSTEM_ROLE_DEFAULTS.user.permissions;
    expect(granted.some((p) => p === "*" || p.startsWith("network"))).toBe(
      false,
    );
  });
});
