import { afterEach, describe, expect, it } from "vitest";
import { OwnedSessions } from "../../../features/file-manager/owned-sessions.js";
import { startLiveHost, type LiveHost } from "./helpers.js";

describe("OwnedSessions", () => {
  const session = (userId: string) => ({ userId });

  it("keeps the same id of two people apart", () => {
    const sessions = new OwnedSessions<{ userId?: string }>();
    const [a, b] = [session("a"), session("b")];
    sessions.set("1", a);
    sessions.set("1", b);
    expect(sessions.get("a", 1)).toBe(a);
    expect(sessions.get("b", "1")).toBe(b);
    expect(sessions.get("c", "1")).toBeUndefined();
    expect(sessions.get(null, "1")).toBeUndefined();
    sessions.drop(a);
    expect(sessions.all()).toEqual([b]);
  });

  it("never drops the session that took a place", () => {
    const sessions = new OwnedSessions<{ userId?: string }>();
    const [old, next] = [session("a"), session("a")];
    sessions.set("1", old);
    sessions.set("1", next);
    sessions.drop(old);
    expect(sessions.get("a", "1")).toBe(next);
  });
});

describe("two people on one host", () => {
  let live: LiveHost;
  afterEach(() => live.close());

  it("both list files under the same session id and end only their own", async () => {
    live = await startLiveHost();
    const as = (user: string) => ({
      get: (route: string) =>
        live.server.request("GET", `${route}?sessionId=s1&path=/`, { user }),
      post: (route: string, body: object = {}) =>
        live.server.request("POST", route, {
          user,
          body: { sessionId: "s1", ...body },
        }),
    });
    const other = as("user-2");
    expect((await other.get("/status")).body.connected).toBe(false);
    expect((await other.get("/listFiles")).status).toBe(400);

    const login = {
      ip: "127.0.0.1",
      port: live.ssh.port,
      username: "tester",
      authType: "password",
      password: "secret",
    };
    expect((await other.post("/connect", login)).status).toBe(200);
    expect(live.ssh.connections()).toBe(2);
    for (const user of ["user-1", "user-2"])
      expect((await as(user).get("/listFiles")).status).toBe(200);

    await other.post("/disconnect");
    expect((await other.get("/listFiles")).status).toBe(400);
    expect((await as("user-1").get("/listFiles")).status).toBe(200);
  });
});
