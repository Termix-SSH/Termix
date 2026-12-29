import { describe, expect, it } from "vitest";
import {
  buildRdpFile,
  launchNativeRdp,
  validateNativeRdpOptions,
} from "../../../features/remote-desktop/native-rdp";

describe("native Windows RDP", () => {
  it("creates a credential-prompting RDP file without a password", () => {
    const result = buildRdpFile({
      host: "server.example.com",
      port: 3390,
      username: "alice",
      domain: "EXAMPLE",
      password: "must-not-be-written",
    } as never);

    expect(result).toContain("full address:s:server.example.com:3390");
    expect(result).toContain("username:s:EXAMPLE\\alice");
    expect(result).toContain("prompt for credentials:i:1");
    expect(result).not.toContain("must-not-be-written");
  });

  it("brackets an IPv6 address", () => {
    expect(buildRdpFile({ host: "fe80::1" })).toContain(
      "full address:s:[fe80::1]:3389",
    );
  });

  it("writes what only a file can say, and never the gateway password", () => {
    const file = buildRdpFile({
      host: "server",
      settings: {
        "gateway-hostname": "gw.example.com",
        "gateway-password": "must-not-be-written",
        "remote-app": "||notepad",
        "remote-app-args": "a.txt",
        "load-balance-info": "tsv://x\r\nusername:s:eve",
        console: "true",
      },
    });
    for (const line of [
      "gatewayhostname:s:gw.example.com:443",
      "gatewayusagemethod:i:1",
      "remoteapplicationprogram:s:||notepad",
      "remoteapplicationcmdline:s:a.txt",
      "loadbalanceinfo:s:tsv://xusername:s:eve",
      "administrative session:i:1",
    ])
      expect(file.split("\r\n")).toContain(line);
    expect(file).not.toContain("must-not-be-written");
  });

  it.each([
    [{}, 0, 0],
    [{ "disable-audio": "false" }, 0, 0],
    [{ "disable-audio": true, "server-audio": true }, 1, 0],
    [{ "disable-audio": true, microphone: true }, 2, 1],
  ])("writes the sound of %j", (settings, sound, microphone) => {
    const lines = buildRdpFile({ host: "server", settings }).split("\r\n");
    expect(lines).toContain(`audiomode:i:${sound}`);
    expect(lines).toContain(`audiocapturemode:i:${microphone}`);
  });

  it("rejects unsafe host and port values", () => {
    expect(() =>
      validateNativeRdpOptions({ host: "bad\r\nvalue" }),
    ).not.toThrow();
    expect(() => validateNativeRdpOptions({ host: "server/path" })).toThrow();
    expect(() =>
      validateNativeRdpOptions({ host: "server", port: 70000 }),
    ).toThrow();
  });

  it("only opens on Windows", async () => {
    const launcher = {
      dataDir: async () => "/x",
      open: async () => {},
      start: async () => ({ success: true }),
    };
    expect(
      await launchNativeRdp({ host: "server" }, launcher, "linux"),
    ).toMatchObject({ success: false });
  });
});
