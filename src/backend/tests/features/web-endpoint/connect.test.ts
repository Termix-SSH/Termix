import { describe, expect, it } from "vitest";
import {
  isRefusedServerTarget,
  serverDial,
} from "../../../features/web-endpoint/connect.js";
import { cleanBase } from "../../../features/web-endpoint/pages.js";
import { urlHost } from "../../../utils/url-host.js";

describe("where this server connects to without SSH", () => {
  it("never this machine, link-local or cloud metadata", () => {
    for (const address of [
      "127.0.0.1",
      "127.9.9.9",
      "0.0.0.0",
      "169.254.169.254",
      "100.100.100.200",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::7f00:1",
      "64:ff9b::a9fe:a9fe",
      "fe80::1",
      "ff02::1",
      "fd00:ec2::254",
      "not an address",
      "",
    ]) {
      expect([address, isRefusedServerTarget(address)]).toEqual([
        address,
        true,
      ]);
    }
  });

  it("allows devices in a private network and outside", () => {
    for (const address of [
      "10.0.0.5",
      "192.168.1.1",
      "100.64.0.9",
      "fd12::5",
      "1.1.1.1",
    ]) {
      expect([address, isRefusedServerTarget(address)]).toEqual([
        address,
        false,
      ]);
    }
  });

  it("dials the address it looked up, not the name", async () => {
    expect(await serverDial("10.0.0.5", 80)).toEqual({
      host: "10.0.0.5",
      port: 80,
    });
    await expect(serverDial("localhost", 80)).rejects.toThrow();
  });
});

describe("addresses", () => {
  it("puts IPv6 in brackets once", () => {
    expect(urlHost("fd12::5")).toBe("[fd12::5]");
    expect(urlHost("[fd12::5]")).toBe("[fd12::5]");
    expect(urlHost("nas.lan")).toBe("nas.lan");
  });

  it("takes only this feature's own path", () => {
    expect(cleanBase("/a/b/plugin-api/web-endpoint")).toBe(
      "/a/b/plugin-api/web-endpoint",
    );
    for (const bad of [
      "/plugin-api/other",
      "x/plugin-api/web-endpoint",
      `${"/a".repeat(200)}/plugin-api/web-endpoint`,
    ]) {
      expect(cleanBase(bad)).toBe("/plugin-api/web-endpoint");
    }
  });
});
