import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  issueApiKeySocketTicket: vi.fn(async () => "ticket"),
  verifyJWTToken: vi.fn(async (): Promise<{ sessionId: string } | null> => ({
    sessionId: "made",
  })),
}));
vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: { getInstance: () => auth },
}));

const { resetSocketSessions, setSocketSessionStore, sweepSocketSessions } =
  await import("../../../auth/socket-sessions.js");
const { endSocketSession } = await import("../../../auth/open-sockets.js");
const { currentLogin, tieToLogin } =
  await import("../../../features/remote-desktop/token-login.js");
const { runAsActor } = await import("../../../plugins/actor.js");

const request = { headers: {}, socket: { remoteAddress: "10.0.0.9" } } as never;
type Store = NonNullable<Parameters<typeof setSocketSessionStore>[0]>;
type Rows = Awaited<ReturnType<Store["findSessions"]>>;
let rows: Rows;

class FakeSocket extends EventEmitter {
  destroyed = false;
  destroy() {
    this.destroyed = true;
    this.emit("close");
  }
}

const row = (extra: Partial<Rows[number]> = {}): Rows[number] => ({
  id: "s-1",
  userId: "user-1",
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  lastActiveAt: new Date().toISOString(),
  idleTimeout: null,
  restriction: null,
  ...extra,
});

const tie = async (login: Parameters<typeof tieToLogin>[0]) => {
  const socket = new FakeSocket();
  const allowed = await tieToLogin(login, request, socket as never);
  return { socket, allowed };
};

beforeEach(() => {
  rows = [row()];
  setSocketSessionStore({
    findSessions: async (ids: string[]) =>
      rows.filter((r) => ids.includes(r.id)),
    touch: async () => {},
    extend: async () => {},
    revoke: async () => {},
    apiKeyUsable: async () => false,
  });
});
afterEach(() => resetSocketSessions());

const login = { userId: "user-1", sessionId: "s-1" };

describe("tieToLogin", () => {
  it("closes the display when its login is ended", async () => {
    const { socket, allowed } = await tie(login);
    expect(allowed).toBe(true);
    endSocketSession("s-1");
    expect(socket.destroyed).toBe(true);
  });

  it.each([
    ["signed out", () => []],
    ["someone else's", () => [row({ userId: "user-2" })]],
    ["expired", () => [row({ expiresAt: new Date(0).toISOString() })]],
    [
      "idle for too long",
      () => [row({ idleTimeout: 60, lastActiveAt: new Date(0).toISOString() })],
    ],
  ])("refuses a login that is %s", async (_what, make) => {
    rows = make();
    expect((await tie(login)).allowed).toBe(false);
  });

  it("gives an API key's display a session that ends with the key", async () => {
    const key = { userId: "user-1", apiKeyId: "k-1" };
    rows = [row({ id: "made" })];
    const { socket, allowed } = await tie(key);
    expect(allowed).toBe(true);
    expect(auth.issueApiKeySocketTicket).toHaveBeenCalledWith("user-1", "k-1");
    await sweepSocketSessions();
    expect(socket.destroyed).toBe(true);

    auth.verifyJWTToken.mockResolvedValueOnce(null);
    expect((await tie(key)).allowed).toBe(false);
  });
});

describe("currentLogin", () => {
  it("is the sign in or API key behind the request", () => {
    expect(currentLogin()).toBeUndefined();
    expect(runAsActor("user-1", "request", currentLogin, "s-1")).toEqual(login);
    expect(
      runAsActor("user-1", "request", currentLogin, undefined, {
        apiKeyId: "k-1",
      }),
    ).toEqual({ userId: "user-1", apiKeyId: "k-1" });
    expect(runAsActor("user-1", "service", currentLogin)).toBeUndefined();
  });
});
