import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  saved: null as Record<string, unknown> | null,
  resolveError: null as Error | null,
  connectError: null as Error | null,
  connected: [] as Array<Record<string, unknown>>,
  resolvedCredential: vi.fn(async (host: Record<string, unknown>) => ({
    ...host,
    password: "from-credential",
  })),
}));

vi.mock("../../../hosts/connect/connect-host.js", () => {
  class SshConnectError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  }
  return {
    SshConnectError,
    resolveConnectHost: async () => {
      if (m.resolveError) throw m.resolveError;
      return m.saved;
    },
    connectHost: async (host: Record<string, unknown>) => {
      m.connected.push(host);
      if (m.connectError) throw m.connectError;
      return { dispose: () => {} };
    },
  };
});
vi.mock("../../../hosts/resolve-host-credentials.js", () => ({
  resolveHostCredentials: m.resolvedCredential,
}));

const {
  classifyTestError,
  formFields,
  testHostConnection,
  testSavedLoginOnHost,
} = await import("../../../hosts/connect/test-connection.js");
const { SshConnectError } =
  await import("../../../hosts/connect/connect-host.js");

const err = (message: string, code?: string) =>
  Object.assign(new Error(message), code ? { code } : {});

beforeEach(() => {
  m.saved = null;
  m.resolveError = null;
  m.connectError = null;
  m.connected = [];
  m.resolvedCredential.mockClear();
});

describe("classifyTestError", () => {
  it("turns connect errors into reason codes", () => {
    const Ctor = SshConnectError as unknown as new (code: string) => Error;
    expect(classifyTestError(new Ctor("missing-secret"))).toBe("auth");
    expect(classifyTestError(new Ctor("totp-required"))).toBe("auth");
    expect(
      classifyTestError(err("All configured authentication methods failed")),
    ).toBe("auth");
    expect(classifyTestError(err("x", "ECONNREFUSED"))).toBe("refused");
    expect(classifyTestError(err("x", "ENOTFOUND"))).toBe("dns");
    expect(classifyTestError(err("x", "EAI_AGAIN"))).toBe("dns");
    expect(classifyTestError(err("x", "EHOSTUNREACH"))).toBe("unreachable");
    expect(classifyTestError(err("Timed out while waiting"))).toBe("timeout");
    expect(classifyTestError(err("Host key does not match"))).toBe("host-key");
    expect(classifyTestError(err("not trusted", "HOST_KEY_UNVERIFIED"))).toBe(
      "new-key",
    );
    expect(classifyTestError(err("changed", "HOST_KEY_CHANGED"))).toBe(
      "host-key",
    );
    expect(classifyTestError("weird")).toBe("other");
  });

  it("blames the jump host or proxy, not the server behind it", () => {
    const atHop = (message: string, code?: string) =>
      Object.assign(err(`Jump host 2/3: ${message}`, code), {
        name: "JumpHostChainError",
      });
    expect(
      classifyTestError(atHop("All configured authentication methods failed")),
    ).toBe("jump-host");
    expect(classifyTestError(atHop("x", "ECONNREFUSED"))).toBe("jump-host");
    expect(classifyTestError(atHop("Timed out waiting"))).toBe("jump-host");
    // A person can look at the key and trust it.
    expect(classifyTestError(atHop("x", "HOST_KEY_CHANGED"))).toBe("host-key");
    expect(classifyTestError(atHop("x", "HOST_KEY_UNVERIFIED"))).toBe(
      "new-key",
    );
    expect(
      classifyTestError(
        err("Failed to forward through jump host: Connection refused"),
      ),
    ).toBe("jump-host");
    expect(
      classifyTestError(err("Proxy connection failed: connect ECONNREFUSED")),
    ).toBe("proxy");
  });
});

describe("formFields", () => {
  it("keeps only known fields with sane values", () => {
    expect(
      formFields({
        ip: "10.0.0.1",
        username: "root",
        password: null,
        port: "2222",
        socks5Port: 99999,
        useSocks5: true,
        forceKeyboardInteractive: "yes",
        jumpHosts: [{ hostId: 4 }, { hostId: "x" }, { hostId: -1 }],
        portKnockSequence: [
          { port: 7000, protocol: "udp", delay: 5 },
          { port: "nope" },
        ],
        credentialId: 0,
        userId: "someone-else",
        id: 77,
      }),
    ).toEqual({
      ip: "10.0.0.1",
      username: "root",
      password: null,
      port: 2222,
      useSocks5: true,
      jumpHosts: [{ hostId: 4 }],
      portKnockSequence: [{ port: 7000, protocol: "udp", delay: 5 }],
    });
  });
});

describe("testHostConnection", () => {
  it("tests a new host as the caller, never with a saved host key", async () => {
    const result = await testHostConnection("u1", null, {
      ip: "10.0.0.1",
      username: "root",
      password: "pw",
    });
    expect(result).toEqual({ ok: true });
    expect(m.connected[0]).toMatchObject({
      id: 0,
      ip: "10.0.0.1",
      port: 22,
      userId: "u1",
      authType: "none",
    });
  });

  it("resolves a saved credential for a new host", async () => {
    await testHostConnection("u1", null, {
      ip: "h",
      authType: "credential",
      credentialId: 5,
    });
    expect(m.resolvedCredential).toHaveBeenCalledWith(
      expect.objectContaining({ credentialId: 5, userId: "u1" }),
      "u1",
    );
    expect(m.connected[0].password).toBe("from-credential");
  });

  it("gives a reason when the login fails", async () => {
    m.connectError = err("x", "ECONNREFUSED");
    expect(await testHostConnection("u1", null, { ip: "h" })).toEqual({
      ok: false,
      reason: "refused",
    });
  });

  it("lets the owner try changed values on a saved host", async () => {
    m.saved = { id: 3, ip: "a", port: 22, userId: "u1", password: "old" };
    await testHostConnection("u1", 3, { password: "new" });
    expect(m.connected[0]).toMatchObject({ id: 3, ip: "a", password: "new" });
  });

  it("drops the host id when the owner changes the address", async () => {
    m.saved = { id: 3, ip: "a", port: 22, userId: "u1" };
    await testHostConnection("u1", 3, { ip: "b" });
    expect(m.connected[0]).toMatchObject({ id: 0, ip: "b" });
  });

  it("tests a shared host only as saved", async () => {
    m.saved = { id: 3, ip: "a", port: 22, userId: "owner" };
    await testHostConnection("u2", 3, { ip: "evil", password: "x" });
    expect(m.connected[0]).toEqual(m.saved);
  });

  it("says not found for a host the caller cannot see", async () => {
    m.resolveError = new Error("Host not found or access denied");
    await expect(testHostConnection("u1", 3, {})).rejects.toThrow();
  });

  it("gives a reason for a connect policy refusal", async () => {
    const Ctor = SshConnectError as unknown as new (code: string) => Error;
    m.resolveError = new Ctor("missing-secret");
    expect(await testHostConnection("u1", 3, {})).toEqual({
      ok: false,
      reason: "auth",
    });
  });
});

describe("testSavedLoginOnHost", () => {
  it("signs in with only the chosen credential", async () => {
    m.saved = {
      id: 3,
      ip: "a",
      port: 22,
      userId: "u1",
      username: "host-user",
      password: "host-password",
      key: "host-key",
    };
    await testSavedLoginOnHost("u1", 3, { id: 9, username: "cred-user" });
    expect(m.resolvedCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        credentialId: 9,
        authType: "credential",
        password: null,
        key: null,
        username: "cred-user",
      }),
      "u1",
    );
  });

  it("is only for the caller's own hosts", async () => {
    m.saved = { id: 3, ip: "a", port: 22, userId: "owner" };
    await expect(testSavedLoginOnHost("u2", 3, { id: 9 })).rejects.toThrow();
    expect(m.connected).toEqual([]);
  });
});
