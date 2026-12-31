import { describe, expect, it, vi } from "vitest";
import { resolveAttemptCredentials } from "../../../features/ssh-terminal/connect-host.js";
import {
  isAskUsername,
  isValidLoginName,
} from "../../../features/shared/ask-username.js";

describe("ask for username", () => {
  it("knows the marker", () => {
    expect(isAskUsername("$ask")).toBe(true);
    expect(isAskUsername(" $ask ")).toBe(true);
    expect(isAskUsername("root")).toBe(false);
  });

  it("takes plain login names only", () => {
    expect(isValidLoginName("site1-user")).toBe(true);
    expect(isValidLoginName("deploy@corp")).toBe(true);
    expect(isValidLoginName("-oProxyCommand")).toBe(false);
    expect(isValidLoginName("a b")).toBe(false);
    expect(isValidLoginName("$ask")).toBe(false);
    expect(isValidLoginName("")).toBe(false);
  });
});

describe("connecting to a host that asks", () => {
  const attempt = (typed: string) => {
    const c = { userId: "u1", ws: { send: vi.fn() } };
    const a = {
      id: 5,
      hostConfig: {},
      clientUsername: typed,
      username: typed,
      ip: "10.0.0.5",
      port: 22,
      sendLog: vi.fn(),
      tunnel: { enabled: false },
      conn: { destroy: vi.fn() },
      connectionTimeout: setTimeout(() => {}, 0),
      resolvedHostData: {
        id: 5,
        username: "$ask",
        password: "stored",
        authType: "password",
      },
    };
    return { c: { ...c, attempt: a, question: null }, a };
  };

  it("logs in as the typed name with the stored password", async () => {
    const { c, a } = attempt("site1");
    await resolveAttemptCredentials(c as never, a as never);
    expect(a.username).toBe("site1");
    expect(a.resolvedHostData.username).toBe("site1");
    expect(a).toMatchObject({
      resolvedCredentials: { username: "site1", password: "stored" },
    });
  });

  it("never sends $ask as the name", async () => {
    const { c, a } = attempt("$ask");
    expect(await resolveAttemptCredentials(c as never, a as never)).toBe(false);
    expect(c.ws.send).toHaveBeenCalledWith(
      expect.stringContaining("Type the username"),
    );
  });
});
