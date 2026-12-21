import { describe, expect, it } from "vitest";
import { tunnelPeerCheck } from "../../../features/remote-desktop/tunnel-peers.js";

const lookup = async (host: string) =>
  host === "guacd"
    ? [
        { address: "172.18.0.5", family: 4 },
        { address: "fd00::5", family: 6 },
      ]
    : Promise.reject(new Error("ENOTFOUND"));

describe("tunnelPeerCheck", () => {
  it("needs no check on a loopback listener", async () => {
    expect(await tunnelPeerCheck("127.0.0.1", "guacd", {}, lookup)).toBeNull();
    expect(await tunnelPeerCheck("::1", "guacd", {}, lookup)).toBeNull();
  });

  it("lets only guacd's own addresses in", async () => {
    const check = (await tunnelPeerCheck("0.0.0.0", "guacd", {}, lookup))!;
    expect(check("172.18.0.5")).toBe(true);
    expect(check("::ffff:172.18.0.5")).toBe(true);
    expect(check("fd00::5")).toBe(true);
    expect(check("172.18.0.6")).toBe(false);
    expect(check("10.0.0.9")).toBe(false);
    expect(check(undefined)).toBe(false);
  });

  it("adds the addresses and subnets in GUACD_TUNNEL_PEERS", async () => {
    const check = (await tunnelPeerCheck(
      "0.0.0.0",
      "guacd-service",
      { GUACD_TUNNEL_PEERS: "10.42.0.0/16, 192.168.1.20, junk, 1.2.3.4/x" },
      lookup,
    ))!;
    expect(check("10.42.7.1")).toBe(true);
    expect(check("192.168.1.20")).toBe(true);
    expect(check("192.168.1.21")).toBe(false);
    expect(check("1.2.3.4")).toBe(false);
  });
});
