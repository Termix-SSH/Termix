import { describe, expect, it } from "vitest";

import { GuacamoleTokenService } from "../../../features/remote-desktop/token-service.js";

describe("GuacamoleTokenService", () => {
  const tokenService = new GuacamoleTokenService();

  it("disables RDP pre-authentication when no credentials are configured", () => {
    const token = tokenService.createRdpToken("windows.example.test", "", "");
    const decrypted = tokenService.verifyToken(token);

    expect(decrypted?.connection.settings).toMatchObject({
      hostname: "windows.example.test",
      port: 3389,
      "ignore-cert": true,
      "disable-auth": true,
    });
    expect(decrypted?.connection.settings.username).toBeUndefined();
    expect(decrypted?.connection.settings.password).toBeUndefined();
  });

  it("keeps normal RDP credential authentication unchanged", () => {
    const token = tokenService.createRdpToken(
      "windows.example.test",
      "Administrator",
      "secret",
    );
    const decrypted = tokenService.verifyToken(token);

    expect(decrypted?.connection.settings).toMatchObject({
      hostname: "windows.example.test",
      username: "Administrator",
      password: "secret",
      port: 3389,
    });
    expect(decrypted?.connection.settings["disable-auth"]).toBeUndefined();
  });

  it("splits a DOMAIN\\user login into the domain and the username", () => {
    const split = tokenService.verifyToken(
      tokenService.createRdpToken("windows.example.test", "CORP\\alice", "s"),
    );
    expect(split?.connection.settings).toMatchObject({
      username: "alice",
      domain: "CORP",
    });

    const kept = tokenService.verifyToken(
      tokenService.createRdpToken("windows.example.test", "CORP\\alice", "s", {
        domain: "OTHER",
      }),
    );
    expect(kept?.connection.settings).toMatchObject({
      username: "CORP\\alice",
      domain: "OTHER",
    });

    const upn = tokenService.verifyToken(
      tokenService.createRdpToken(
        "windows.example.test",
        "alice@corp.test",
        "s",
      ),
    );
    expect(upn?.connection.settings.username).toBe("alice@corp.test");
    expect(upn?.connection.settings.domain).toBeUndefined();
  });

  it("mints an ARD connection as vnc", () => {
    const termixMeta = {
      termixConnectId: "connect-ard",
      hostId: 8,
      hostName: "mac",
      ownerUserId: "user-1",
      protocol: "ard" as const,
      tabInstanceId: null,
    };
    const token = tokenService.createArdToken(
      "mac.example.test",
      "alice",
      "secret",
      {},
      termixMeta,
    );
    const decrypted = tokenService.verifyToken(token);

    expect(decrypted?.connection.type).toBe("vnc");
    expect(decrypted?.connection.settings).toMatchObject({
      cursor: "local",
      hostname: "mac.example.test",
      username: "alice",
      password: "secret",
      port: 5900,
    });
    expect(decrypted?.termixMeta?.protocol).toBe("ard");
  });

  it("preserves termixMeta through the encrypt/decrypt round trip", () => {
    const termixMeta = {
      termixConnectId: "connect-1",
      hostId: 7,
      hostName: "windows",
      ownerUserId: "user-1",
      protocol: "rdp" as const,
      tabInstanceId: null,
    };
    const token = tokenService.createRdpToken(
      "windows.example.test",
      "Administrator",
      "secret",
      {},
      termixMeta,
    );

    expect(tokenService.verifyToken(token)?.termixMeta).toEqual(termixMeta);
  });

  it("createJoinToken sets connection.join, not connection.type", () => {
    const token = tokenService.createJoinToken("conn-123", true);
    const decrypted = tokenService.verifyToken(token);

    expect(decrypted?.connection.join).toBe("conn-123");
    expect(decrypted?.connection.type).toBeUndefined();
    expect(decrypted?.connection.readOnly).toBe(true);
  });

  it("createJoinToken round-trips a read-write join", () => {
    const token = tokenService.createJoinToken("conn-456", false);
    const decrypted = tokenService.verifyToken(token);

    expect(decrypted?.connection.join).toBe("conn-456");
    expect(decrypted?.connection.readOnly).toBe(false);
  });
});
