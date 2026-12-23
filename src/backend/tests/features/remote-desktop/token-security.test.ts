/**
 * A display token is the only credential on the public /display socket, so
 * it has to be one this server minted, unedited and recent.
 */

import { describe, expect, it } from "vitest";
import {
  GuacamoleTokenService,
  TOKEN_TTL_MS,
  isServerOwnedSetting,
} from "../../../features/remote-desktop/token-service.js";

process.env.GUACAMOLE_ENCRYPTION_KEY = "ab".repeat(32);

function decode(token: string) {
  return JSON.parse(Buffer.from(token, "base64").toString("utf8")) as {
    iv: string;
    value: string;
    mac: string;
  };
}

function encode(data: unknown): string {
  return Buffer.from(JSON.stringify(data)).toString("base64");
}

describe("verifyToken", () => {
  it("accepts a fresh token it minted", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createRdpToken("10.0.0.7", "admin", "secret");
    expect(tokens.verifyToken(token)?.connection.settings.hostname).toBe(
      "10.0.0.7",
    );
  });

  it("refuses an edited ciphertext or IV", () => {
    const tokens = new GuacamoleTokenService();
    const data = decode(tokens.createRdpToken("10.0.0.7", "admin", "secret"));
    const iv = Buffer.from(data.iv, "base64");
    iv[0] ^= 0xff;
    expect(
      tokens.verifyToken(encode({ ...data, iv: iv.toString("base64") })),
    ).toBeNull();
    const ciphertext = Buffer.from(data.value, "base64");
    ciphertext[0] ^= 0xff;
    expect(
      tokens.verifyToken(
        encode({ ...data, value: ciphertext.toString("base64") }),
      ),
    ).toBeNull();
  });

  it("refuses a token with no MAC, as guacamole-lite alone would accept", () => {
    const tokens = new GuacamoleTokenService();
    const { iv, value } = decode(tokens.createRdpToken("h", "u", "p"));
    expect(tokens.verifyToken(encode({ iv, value }))).toBeNull();
  });

  it("refuses a token once it is older than the TTL", () => {
    let now = 1_000_000;
    const tokens = new GuacamoleTokenService(undefined, () => now);
    const token = tokens.createJoinToken("session-1", true);
    now += TOKEN_TTL_MS - 1;
    expect(tokens.verifyToken(token)).not.toBeNull();
    now += 2;
    expect(tokens.verifyToken(token)).toBeNull();
  });

  it("refuses garbage", () => {
    const tokens = new GuacamoleTokenService();
    expect(tokens.verifyToken("not-a-token")).toBeNull();
    expect(tokens.verifyToken(encode({ iv: 1 }))).toBeNull();
  });
});

describe("consumeToken", () => {
  it("opens one display per host token", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createRdpToken("10.0.0.7", "admin", "secret");
    expect(tokens.consumeToken(token)).not.toBeNull();
    expect(tokens.consumeToken(token)).toBeNull();
  });

  it("keeps each host token separate", () => {
    const tokens = new GuacamoleTokenService();
    const first = tokens.createVncToken("10.0.0.7", undefined, "secret");
    const second = tokens.createVncToken("10.0.0.7", undefined, "secret");
    expect(tokens.consumeToken(first)).not.toBeNull();
    expect(tokens.consumeToken(second)).not.toBeNull();
  });

  it("lets a join token open several viewers", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createJoinToken("session-1", true);
    expect(tokens.consumeToken(token)).not.toBeNull();
    expect(tokens.consumeToken(token)).not.toBeNull();
  });

  it("refuses a forged or expired token without spending anything", () => {
    let now = 1_000_000;
    const tokens = new GuacamoleTokenService(undefined, () => now);
    expect(tokens.consumeToken("not-a-token")).toBeNull();
    const token = tokens.createTelnetToken("10.0.0.7");
    now += TOKEN_TTL_MS + 1;
    expect(tokens.consumeToken(token)).toBeNull();
  });
});

describe("isServerOwnedSetting", () => {
  it.each([
    "guacdHost",
    "guacdPort",
    "drive-path",
    "create-drive-path",
    "recording-path",
    "recording-name",
    "create-recording-path",
    "typescript-path",
    "sftp-private-key-path",
    "termix-h264",
  ])("keeps %s for the server", (key) => {
    expect(isServerOwnedSetting(key)).toBe(true);
  });

  it.each([
    "width",
    "security",
    "ignore-cert",
    "color-depth",
    "enable-drive",
    "recording-exclude-output",
    "recording-exclude-mouse",
    "recording-include-keys",
  ])("lets a caller set %s", (key) => {
    expect(isServerOwnedSetting(key)).toBe(false);
  });
});
