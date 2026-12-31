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

describe("verifyToken", () => {
  it("accepts a fresh token it minted", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createRdpToken("10.0.0.7", "admin", "secret");
    expect(tokens.verifyToken(token)?.connection.settings.hostname).toBe(
      "10.0.0.7",
    );
  });

  it("refuses a token with any byte changed or cut off", () => {
    const tokens = new GuacamoleTokenService();
    const sealed = Buffer.from(
      tokens.createRdpToken("10.0.0.7", "admin", "secret"),
      "base64url",
    );
    // The IV, the content and the tag.
    for (const at of [0, 20, sealed.length - 1]) {
      const edited = Buffer.from(sealed);
      edited[at] ^= 0xff;
      expect(tokens.verifyToken(edited.toString("base64url"))).toBeNull();
    }
    expect(
      tokens.verifyToken(sealed.subarray(0, -1).toString("base64url")),
    ).toBeNull();
  });

  it("refuses a token another start of the server made", () => {
    const token = new GuacamoleTokenService().createRdpToken("h", "u", "p");
    expect(new GuacamoleTokenService().verifyToken(token)).toBeNull();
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
    expect(tokens.verifyToken("")).toBeNull();
    expect(tokens.verifyToken("A".repeat(200))).toBeNull();
  });
});

describe("consumeToken", () => {
  it("opens one display per host token", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createRdpToken("10.0.0.7", "admin", "secret");
    expect(tokens.consumeToken(token)).not.toBeNull();
    expect(tokens.consumeToken(token)).toBeNull();
  });

  it("counts the same token as one however it is written", () => {
    const tokens = new GuacamoleTokenService();
    const token = tokens.createRdpToken("10.0.0.7", "admin", "secret");
    expect(tokens.consumeToken(token)).not.toBeNull();
    for (const copy of [`${token}=`, `${token}\n`, ` ${token}`]) {
      expect(tokens.consumeToken(copy)).toBeNull();
    }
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
