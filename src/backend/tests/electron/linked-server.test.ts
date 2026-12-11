import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const linked = require("../../../../electron/linked-server.cjs") as {
  setLinkedServer: (config: unknown) => void;
  getLinkedServer: () => Record<string, unknown> | null;
  isLinkedOrigin: (url: string) => boolean;
  applyLinkHeaders: (
    url: string,
    headers: Record<string, string>,
  ) => Record<string, string>;
  ownLoginFor: (
    method: string,
    url: string,
    headers: Record<string, string>,
  ) => string | null;
  linkedRequestHeaders: (
    extra?: Record<string, string>,
  ) => Record<string, string>;
  answerLogin: (
    authInfo: { isProxy?: boolean } | null,
    url: string,
  ) => { username: string; password: string } | null;
};

const ORIGIN = "https://termix.example";

beforeEach(() => {
  linked.setLinkedServer(null);
});

describe("linked server in Electron main", () => {
  it("adds proxy headers only for the linked origin", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      headers: [{ name: "CF-Access-Client-Id", value: "id" }],
    });
    expect(
      linked.applyLinkHeaders(`${ORIGIN}/sync/v2/info`, { Accept: "x" }),
    ).toEqual({ Accept: "x", "CF-Access-Client-Id": "id" });
    expect(
      linked.applyLinkHeaders("https://elsewhere.example/", { Accept: "x" }),
    ).toEqual({ Accept: "x" });
  });

  it("treats WebSocket upgrades to the linked server as the linked origin", () => {
    linked.setLinkedServer({ origin: ORIGIN });
    expect(linked.isLinkedOrigin(`${ORIGIN}/host/status`)).toBe(true);
    expect(
      linked.isLinkedOrigin("wss://termix.example/plugin-ws/ssh-terminal"),
    ).toBe(true);
    expect(linked.isLinkedOrigin("wss://termix.example:443/")).toBe(true);
    expect(linked.isLinkedOrigin("ws://termix.example/")).toBe(false);
    expect(linked.isLinkedOrigin("wss://termix.example:8443/")).toBe(false);
    expect(linked.isLinkedOrigin("wss://other.example/")).toBe(false);
    expect(linked.isLinkedOrigin("not a url")).toBe(false);

    linked.setLinkedServer({ origin: "http://termix.example:8080" });
    expect(linked.isLinkedOrigin("ws://termix.example:8080/ws")).toBe(true);
    expect(linked.isLinkedOrigin("wss://termix.example:8080/ws")).toBe(false);
    expect(linked.isLinkedOrigin("ws://termix.example/ws")).toBe(false);
  });

  it("adds proxy headers and basic auth to the terminal WebSocket", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      headers: [{ name: "CF-Access-Client-Id", value: "id" }],
      basicAuth: { username: "gate", password: "pw" },
    });
    expect(
      linked.applyLinkHeaders(
        "wss://termix.example/plugin-ws/ssh-terminal/terminal",
        { Upgrade: "websocket" },
      ),
    ).toEqual({
      Upgrade: "websocket",
      "CF-Access-Client-Id": "id",
      Authorization: `Basic ${Buffer.from("gate:pw").toString("base64")}`,
    });
    expect(
      linked.answerLogin({}, "wss://termix.example/plugin-ws/ssh-terminal"),
    ).toEqual({ username: "gate", password: "pw" });
    expect(
      linked.applyLinkHeaders("wss://other.example/", { Upgrade: "websocket" }),
    ).toEqual({ Upgrade: "websocket" });
  });

  it("moves a Termix bearer into the jwt cookie when basic auth is in front", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      basicAuth: { username: "gate", password: "pw" },
    });
    const headers = linked.applyLinkHeaders(`${ORIGIN}/host/status`, {
      authorization: "Bearer tok",
      Cookie: "a=b",
    });
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from("gate:pw").toString("base64")}`,
    );
    expect(headers.authorization).toBeUndefined();
    expect(headers.Cookie).toBe("a=b; jwt=tok");
  });

  it("builds main's own request headers with the session", () => {
    linked.setLinkedServer({ origin: ORIGIN, token: "tok" });
    expect(linked.linkedRequestHeaders()).toEqual({
      "X-Electron-App": "true",
      Authorization: "Bearer tok",
    });
  });

  it("answers basic auth challenges from the linked origin only", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      basicAuth: { username: "gate", password: "pw" },
    });
    expect(linked.answerLogin({}, `${ORIGIN}/`)).toEqual({
      username: "gate",
      password: "pw",
    });
    expect(linked.answerLogin({ isProxy: true }, `${ORIGIN}/`)).toBeNull();
    expect(linked.answerLogin({}, "https://other.example/")).toBeNull();
  });

  it("takes the session only from POST to the link's own frame token route", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      serverUrl: `${ORIGIN}/current/`,
    });
    const url = `${ORIGIN}/current/plugins/frame-tokens`;
    const bearer = { Authorization: "Bearer tok" };
    expect(linked.ownLoginFor("POST", url, bearer)).toBe("tok");
    expect(
      linked.ownLoginFor("post", url, { authorization: "bearer tok" }),
    ).toBe("tok");
    // Every other request keeps the remembered cookie as before.
    for (const method of ["GET", "PUT", "OPTIONS"]) {
      expect(linked.ownLoginFor(method, url, bearer)).toBeNull();
    }
    for (const other of [
      `${ORIGIN}/other/plugins/frame-tokens`,
      `${ORIGIN}/plugins/frame-tokens`,
      `${ORIGIN}/current/plugins/frame-tokens/x`,
      `${ORIGIN}/current/host/status`,
      "https://other.example/current/plugins/frame-tokens",
    ]) {
      expect(linked.ownLoginFor("POST", other, bearer)).toBeNull();
    }
    expect(linked.ownLoginFor("POST", url, {})).toBeNull();
    expect(
      linked.ownLoginFor("POST", url, { Authorization: "Basic abc" }),
    ).toBeNull();
    expect(
      linked.ownLoginFor("POST", url, { Authorization: "Bearer a; jwt=b" }),
    ).toBeNull();
    linked.setLinkedServer({ origin: ORIGIN });
    expect(
      linked.ownLoginFor("POST", `${ORIGIN}/plugins/frame-tokens`, bearer),
    ).toBe("tok");
    linked.setLinkedServer(null);
    expect(linked.ownLoginFor("POST", url, bearer)).toBeNull();
  });

  it("takes the session from GET to the link's host id lookup only", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      serverUrl: `${ORIGIN}/current/`,
    });
    const url = `${ORIGIN}/current/sync/v2/hosts/sync-1`;
    const bearer = { Authorization: "Bearer tok" };
    expect(linked.ownLoginFor("GET", url, bearer)).toBe("tok");
    for (const method of ["POST", "PUT", "DELETE"]) {
      expect(linked.ownLoginFor(method, url, bearer)).toBeNull();
    }
    for (const other of [
      `${ORIGIN}/current/sync/v2/hosts`,
      `${ORIGIN}/current/sync/v2/hosts/`,
      `${ORIGIN}/current/sync/v2/hosts/sync-1/x`,
      `${ORIGIN}/other/sync/v2/hosts/sync-1`,
      `${ORIGIN}/current/sync/v2/info`,
      "https://other.example/current/sync/v2/hosts/sync-1",
    ]) {
      expect(linked.ownLoginFor("GET", other, bearer)).toBeNull();
    }
    expect(linked.ownLoginFor("GET", url, {})).toBeNull();
  });

  it.each([
    [
      "basic auth",
      { basicAuth: { username: "gate", password: "pw" } },
      `Basic ${Buffer.from("gate:pw").toString("base64")}`,
    ],
    [
      "a custom Authorization header",
      { headers: [{ name: "Authorization", value: "Bearer proxy-key" }] },
      "Bearer proxy-key",
    ],
  ])(
    "keeps the frame token and host id requests' own session when %s takes Authorization",
    (_name, proxy, proxyAuthorization) => {
      linked.setLinkedServer({ origin: ORIGIN, ...proxy });
      for (const [method, url] of [
        ["POST", `${ORIGIN}/plugins/frame-tokens`],
        ["GET", `${ORIGIN}/sync/v2/hosts/sync-1`],
      ]) {
        const sent = { Authorization: "Bearer tok" };
        // What main.cjs does: the request's own session goes in as the jwt
        // cookie in place of a remembered login, then the proxy headers apply.
        const own = linked.ownLoginFor(method, url, sent);
        expect(own).toBe("tok");
        const headers = linked.applyLinkHeaders(url, {
          ...sent,
          Cookie: `jwt=${own}`,
        });
        const authorization = Object.entries(headers)
          .filter(([name]) => name.toLowerCase() === "authorization")
          .map(([, value]) => value);
        expect(authorization).toEqual([proxyAuthorization]);
        // Termix reads the first jwt cookie: the captured session.
        expect(headers.Cookie).toMatch(/^jwt=tok(;|$)/);
      }
    },
  );

  it("forgets everything on unlink", () => {
    linked.setLinkedServer({ origin: ORIGIN, token: "tok" });
    linked.setLinkedServer(null);
    expect(linked.getLinkedServer()).toBeNull();
    expect(linked.isLinkedOrigin(`${ORIGIN}/`)).toBe(false);
  });
});

describe("link config from the backend", () => {
  it.each(["file:///etc", "javascript:alert(1)", "not a url", 42])(
    "drops a link to %s",
    (origin) => {
      linked.setLinkedServer({ origin });
      expect(linked.getLinkedServer()).toBeNull();
    },
  );

  it("stores the parsed origin, not the given string", () => {
    linked.setLinkedServer({ origin: "https://termix.example/some/path" });
    expect(linked.getLinkedServer()?.origin).toBe(ORIGIN);
  });

  it("drops headers that could split a request", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      headers: [
        { name: "X-Good", value: "ok" },
        { name: "X-Bad", value: "a\r\nInjected: 1" },
        { name: "Bad Name", value: "x" },
        { name: "X-Num", value: 1 },
      ],
    });
    expect(linked.applyLinkHeaders(`${ORIGIN}/`, {})).toEqual({
      "X-Good": "ok",
    });
  });

  it("adds a proxy cookie to the request's own cookies (#1957)", () => {
    linked.setLinkedServer({
      origin: ORIGIN,
      headers: [{ name: "Cookie", value: "authelia_session=abc" }],
    });
    expect(
      linked.applyLinkHeaders(`${ORIGIN}/users/me`, { cookie: "jwt=tok" }),
    ).toEqual({ cookie: "jwt=tok; authelia_session=abc" });
    expect(linked.applyLinkHeaders(`${ORIGIN}/users/me`, {})).toEqual({
      Cookie: "authelia_session=abc",
    });
  });
});
