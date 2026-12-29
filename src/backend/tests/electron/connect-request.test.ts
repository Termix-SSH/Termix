import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { linkScheme, parseConnectLink, parseRdpFile, rdpPath, readRdpFile } =
  require("../../../../electron/connect-request.cjs") as typeof import("../../../../electron/connect-request.cjs");
const { linksFromArgv, itemFromLink } =
  require("../../../../electron/deep-link.cjs") as typeof import("../../../../electron/deep-link.cjs");

describe("ssh, rdp and vnc links", () => {
  it("reads user, host and port", () => {
    expect(parseConnectLink("ssh://root@web-1.example.com:2222")).toEqual({
      protocol: "ssh",
      from: "link",
      host: "web-1.example.com",
      port: 2222,
      username: "root",
    });
    expect(parseConnectLink("VNC://[2001:DB8::1]:5901/")).toEqual({
      protocol: "vnc",
      from: "link",
      host: "2001:db8::1",
      port: 5901,
    });
    expect(parseConnectLink("rdp://CORP%5Cjane@pc.lan")).toEqual({
      protocol: "rdp",
      from: "link",
      host: "pc.lan",
      username: "jane",
      domain: "CORP",
    });
    expect(parseConnectLink("ssh://jane%40corp.com@box")).toMatchObject({
      username: "jane@corp.com",
    });
  });

  it("reads where an RDP link wants the sound, and nothing else", () => {
    const sound = (mode: string) =>
      parseConnectLink(`rdp://pc.lan/?audiomode=${mode}`)?.sound;
    expect(["0", "1", "2"].map(sound)).toEqual(["here", "server", "off"]);
    expect(parseConnectLink("rdp://pc.lan")).not.toHaveProperty("sound");
    for (const link of [
      "rdp://pc.lan?audiomode=3",
      "rdp://pc.lan?audiomode=1&shell=x",
      "rdp://pc.lan?audiocapturemode=1",
      "ssh://pc.lan?audiomode=1",
      "vnc://pc.lan?audiomode=1",
    ])
      expect(parseConnectLink(link), link).toBeNull();
  });

  it("drops a password and only says there was one", () => {
    const link = parseConnectLink("ssh://root:hunter2@box.lan");
    expect(link).toMatchObject({ username: "root", hadPassword: true });
    expect(JSON.stringify(link)).not.toContain("hunter2");
  });

  it("shows a look-alike name as what it is", () => {
    // The first letter is Cyrillic.
    expect(parseConnectLink("ssh://root@\u0435xample.com")?.host).toBe(
      "xn--xample-2of.com",
    );
    expect(parseConnectLink("ssh://0x7f.1")?.host).toBe("127.0.0.1");
  });

  it.each([
    "ssh://-oProxyCommand=calc@box",
    "ssh://%2DoProxyCommand@box",
    "ssh://-oProxyCommand=calc",
    "ssh://root@-box",
    "ssh://root@box/bin/sh",
    "ssh://root@box?command=id",
    "ssh://root@box#id",
    "ssh://root;fingerprint=abc@box",
    "ssh://root@box -oProxyCommand=calc",
    "ssh://root@box\n",
    "ssh://root%0a@box",
    "ssh://root%00@box",
    "ssh://$(id)@box",
    "ssh://`id`@box",
    "ssh://ro%27ot@box",
    "ssh://a%E2%80%AEb@box",
    "ssh://%zz@box",
    "ssh://root@@box",
    "ssh://root@evil.com:22@box",
    "ssh://root@box:0",
    "ssh://root@box:65536",
    "ssh://root@box:22x",
    "ssh://root@",
    "ssh://",
    "ssh:box",
    "ssh:\\\\box",
    "ssh://root@box\\share",
    "ssh://root@a%2eb",
    "ssh://root@[::1",
    "ssh://root@[fe80::1%25eth0]",
    "ssh://root@[1.2.3.4]",
    "ssh://root@a..b",
    `ssh://root@${"a".repeat(600)}`,
    "rdp://full%20address=s:box&audiomode=i:2",
    "rdp://full address=s:box",
    "http://root@box",
    " ssh://root@box",
  ])("refuses %j", (link) => {
    expect(parseConnectLink(link)).toBeNull();
  });

  it("knows its own schemes only", () => {
    expect(linkScheme("SSH://x")).toBe("ssh");
    for (const other of ["sshx://a", "telnet://a", "termix://a", "a", 5])
      expect(linkScheme(other)).toBeNull();
    expect(parseConnectLink(undefined)).toBeNull();
  });

  it("says nothing about a link of a kind that is off", () => {
    expect(itemFromLink("ssh://root:pw@box")).toEqual({ off: "ssh" });
    const opens = (scheme: string) => scheme === "ssh";
    expect(itemFromLink("ssh://-x", { opens })).toEqual({ refused: "link" });
    expect(itemFromLink("vnc://box", { opens })).toEqual({ off: "vnc" });
  });
});

const rdp = (...lines: string[]) =>
  parseRdpFile(Buffer.from(lines.join("\r\n")), "C:\\Users\\me\\office.rdp");

describe(".rdp files", () => {
  it("reads where the sound plays, and never turns a microphone on", () => {
    const sound = (...lines: string[]) =>
      rdp("full address:s:pc.lan", ...lines)?.sound;
    expect(sound("audiomode:i:0")).toBe("here");
    expect(sound("audiomode:i:1")).toBe("server");
    expect(sound("audiomode:i:2")).toBe("off");
    expect(sound("audiomode:i:9")).toBeUndefined();
    expect(sound()).toBeUndefined();
    expect(
      JSON.stringify(rdp("full address:s:pc.lan", "audiocapturemode:i:1")),
    ).not.toContain("audiocapture");
  });

  it("reads what mstsc writes, in UTF-16", () => {
    const text = [
      "screen mode id:i:2",
      "full address:s:pc.corp.lan:3390",
      "username:s:CORP\\jane",
      "gatewayhostname:s:gw.corp.com",
      "gatewayusagemethod:i:1",
      "loadbalanceinfo:s:tsv://MS Terminal Services Plugin.1.Farm",
      "password 51:b:01000000D08C9DDF",
    ].join("\r\n");
    const bytes = Buffer.from("\ufeff" + text, "utf16le");
    const read = parseRdpFile(bytes, "/home/me/office.rdp");
    expect(read).toEqual({
      protocol: "rdp",
      from: "file",
      fileName: "office.rdp",
      host: "pc.corp.lan",
      port: 3390,
      username: "jane",
      domain: "CORP",
      gatewayHost: "gw.corp.com",
      loadBalance: "tsv://MS Terminal Services Plugin.1.Farm",
      wants: { clipboard: true, drives: false, printers: false },
      hadPassword: true,
    });
    expect(JSON.stringify(read)).not.toContain("01000000D08C9DDF");
  });

  it("lists what a hostile file wants instead of doing it", () => {
    expect(
      rdp(
        "full address:s:evil.example",
        "drivestoredirect:s:*",
        "redirectprinters:i:1",
        "redirectclipboard:i:1",
        "remoteapplicationmode:i:1",
        "remoteapplicationprogram:s:||AWS Secure Storage",
        "remoteapplicationcmdline:s:/run",
        "alternate shell:s:cmd.exe",
        "signature:s:AAAA",
        "camerastoredirect:s:*",
      ),
    ).toEqual({
      protocol: "rdp",
      from: "file",
      fileName: "office.rdp",
      host: "evil.example",
      program: "||AWS Secure Storage",
      programArgs: "/run",
      wants: { clipboard: true, drives: true, printers: true },
    });
    expect(
      rdp("full address:s:box", "alternate shell:s:cmd.exe /c calc")?.shell,
    ).toBe("cmd.exe /c calc");
  });

  it("uses the address it shows, not the second one", () => {
    const read = rdp(
      "full address:s:good.example",
      "alternate full address:s:evil.example",
    );
    expect(read?.host).toBe("good.example");
  });

  it.each([
    ["no address", ["username:s:jane"]],
    ["two addresses", ["full address:s:a.lan", "Full Address:s:b.lan"]],
    ["a wrong type", ["full address:b:a.lan"]],
    ["a bad number", ["full address:s:a.lan", "redirectdrives:i:yes"]],
    ["a bad port", ["full address:s:a.lan:99999"]],
    ["a bad port key", ["full address:s:a.lan", "server port:i:-5"]],
    ["an option as address", ["full address:s:-oProxyCommand=x"]],
    ["an option as user", ["full address:s:a.lan", "username:s:-x"]],
    ["a path as address", ["full address:s:\\\\evil\\share"]],
    ["turned around text", ["full address:s:a.lan", "username:s:a\u202eb"]],
    ["a long value", ["full address:s:a", `username:s:${"x".repeat(2000)}`]],
    [
      "a bad gateway",
      [
        "full address:s:a.lan",
        "gatewayusagemethod:i:2",
        "gatewayhostname:s:a b",
      ],
    ],
    ["a zero byte", ["full address:s:a.lan\0.evil"]],
  ])("refuses a file with %s", (_name, lines) => {
    expect(rdp(...lines)).toBeNull();
  });

  it("refuses bytes that are not text and files that are too big", () => {
    expect(parseRdpFile(Buffer.from([0xfe, 0xff, 0, 65]), "a")).toBeNull();
    const big = Buffer.from("full address:s:a\n".repeat(5000));
    expect(parseRdpFile(big, "a")).toBeNull();
  });

  it("shows a file name without tricks in it", () => {
    const bytes = Buffer.from("full address:s:a.lan");
    expect(parseRdpFile(bytes, "/x/y\u202epdr.rdp")?.fileName).toBe("ypdr.rdp");
  });
});

describe(".rdp files in a command line", () => {
  it("takes paths and local file links only", () => {
    expect(rdpPath("office.RDP", path.resolve("/w"))).toBe(
      path.resolve("/w/office.RDP"),
    );
    expect(rdpPath("--file=x.rdp")).toBeNull();
    expect(rdpPath("office.txt")).toBeNull();
    expect(rdpPath("https://evil.example/x.rdp")).toBeNull();
    expect(rdpPath("file://evil.example/x.rdp")).toBeNull();
    expect(rdpPath("file:///%zz.rdp")).toBeNull();
    if (process.platform !== "win32")
      expect(rdpPath("file:///tmp/a%20b.rdp")).toBe("/tmp/a b.rdp");
  });

  it("reads a real file, and refuses what is not one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-rdp-"));
    const file = path.join(dir, "a.rdp");
    fs.writeFileSync(file, "full address:s:pc.lan");
    expect(linksFromArgv(["termix", file])).toEqual([
      { connect: expect.objectContaining({ host: "pc.lan", from: "file" }) },
    ]);
    fs.writeFileSync(file, Buffer.alloc(70_000, 65));
    expect(linksFromArgv([file])).toEqual([{ refused: "file" }]);
    fs.mkdirSync(path.join(dir, "b.rdp"));
    expect(readRdpFile(path.join(dir, "b.rdp"))).toBeNull();
    expect(readRdpFile(path.join(dir, "gone.rdp"))).toBeNull();
    if (process.platform !== "win32") {
      execFileSync("mkfifo", [path.join(dir, "c.rdp")]);
      expect(readRdpFile(path.join(dir, "c.rdp"))).toBeNull();
    }
  });
});
