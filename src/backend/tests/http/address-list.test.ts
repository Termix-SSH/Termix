import { describe, expect, it } from "vitest";
import {
  addressInList,
  addressListError,
  cleanAddressEntry,
  MAX_ADDRESSES,
  plainAddress,
  readAddressList,
} from "../../http/address-list.js";

describe("address lists", () => {
  it.each([
    [" 10.0.0.1 ", "10.0.0.1"],
    ["10.0.0.0/8", "10.0.0.0/8"],
    ["2001:DB8::1", "2001:db8::1"],
    ["2001:db8::/32", "2001:db8::/32"],
    ["::ffff:10.0.0.1", "10.0.0.1"],
    ["::ffff:a00:1", "10.0.0.1"],
    ["::ffff:10.0.0.0/104", "10.0.0.0/8"],
    ["0.0.0.0/0", "0.0.0.0/0"],
  ])("takes %s", (typed, stored) => {
    expect(cleanAddressEntry(typed)).toBe(stored);
  });

  it.each([
    "example.com",
    "10.0.0.1/33",
    "10.0.0.1/",
    "10.0.0.1/8/8",
    "10.0.0.1/-1",
    "2001:db8::/129",
    "::ffff:10.0.0.0/64",
    "fe80::1%eth0",
    "10.0.0",
    "",
    7,
  ])("refuses %s", (typed) => {
    expect(cleanAddressEntry(typed)).toBeNull();
  });

  it("drops empty lines and doubles, and names what is wrong", () => {
    expect(readAddressList(["10.0.0.1", " ", "::ffff:10.0.0.1"])).toEqual({
      addresses: ["10.0.0.1"],
    });
    expect(addressListError(readAddressList(["10.0.0.1", "nope"]))).toContain(
      "nope",
    );
    expect(addressListError(readAddressList("10.0.0.1"))).toBeTruthy();
    const many = Array.from({ length: MAX_ADDRESSES + 1 }, (_, i) => `::${i}`);
    expect(addressListError(readAddressList(many))).toContain("At most");
  });

  it("matches IPv4 however it is written, and only its own family", () => {
    const list = ["192.168.1.0/24", "2001:db8::/32"];
    for (const address of [
      "192.168.1.9",
      "::ffff:192.168.1.9",
      "::FFFF:c0a8:109",
      "0:0:0:0:0:ffff:c0a8:0109",
      "2001:db8::5",
      "2001:db8::5%eth0",
    ]) {
      expect(addressInList(address, list)).toBe(true);
    }
    for (const address of [
      "192.168.2.9",
      "::ffff:192.168.2.9",
      "::192.168.1.9",
      "2001:db9::5",
      "unknown",
      "192.168.1.9, 10.0.0.1",
      "",
      undefined,
    ]) {
      expect(addressInList(address, list)).toBe(false);
    }
    // Every IPv6 address is not every IPv4 address.
    expect(addressInList("::ffff:1.2.3.4", ["::/0"])).toBe(false);
    expect(addressInList("1.2.3.4", [])).toBe(false);
    expect(plainAddress("::ffff:1.2.3.4")).toBe("1.2.3.4");
  });
});
