import { describe, expect, it } from "vitest";
import { parsePastedAddress } from "@/hosts/editor/parse-address";

describe("parsePastedAddress", () => {
  it("reads an ssh command", () => {
    expect(parsePastedAddress("ssh admin@10.0.0.5 -p 2222")).toEqual({
      ip: "10.0.0.5",
      port: 2222,
      username: "admin",
    });
    expect(parsePastedAddress("ssh -p2200 -l root web.lan")).toEqual({
      ip: "web.lan",
      port: 2200,
      username: "root",
    });
    expect(parsePastedAddress("ssh -i ~/.ssh/id -A deploy@box")).toEqual({
      ip: "box",
      username: "deploy",
    });
  });

  it("reads user@host:port and urls", () => {
    expect(parsePastedAddress("pi@raspberry:2022")).toEqual({
      ip: "raspberry",
      port: 2022,
      username: "pi",
    });
    expect(parsePastedAddress("ssh://me@host.example:22")).toEqual({
      ip: "host.example",
      port: 22,
      username: "me",
    });
    expect(parsePastedAddress("[fe80::1]:2200")).toEqual({
      ip: "fe80::1",
      port: 2200,
    });
  });

  it("leaves plain addresses alone", () => {
    expect(parsePastedAddress("10.0.0.5")).toBeNull();
    expect(parsePastedAddress("fe80::1")).toBeNull();
    expect(parsePastedAddress("")).toBeNull();
    expect(parsePastedAddress("not an address")).toBeNull();
    expect(parsePastedAddress("host:99999")).toBeNull();
    expect(parsePastedAddress("ssh")).toBeNull();
  });
});
