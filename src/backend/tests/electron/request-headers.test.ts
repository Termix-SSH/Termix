import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeState } from "./fake-electron";

const require = createRequire(import.meta.url);
const {
  createRequestHeaders,
} = require("../../../../electron/request-headers.cjs");
const {
  setLinkedServer,
  setSignInServer,
} = require("../../../../electron/linked-server.cjs");

const LOCAL = "http://127.0.0.1:30005";

function harness(login?: string) {
  const loginCookies = {
    find: vi.fn(() => (login ? { value: login } : null)),
    remember: vi.fn(),
  };
  const headers = createRequestHeaders({
    state: fakeState({ backendPort: 30005 }),
    loginCookies,
    launchSecret: "launch-secret",
    userAgent: "Termix-Desktop/27.1.0",
    isDev: false,
  });
  const request = (url: string, requestHeaders = {}, method = "GET") =>
    headers.forRequest({ url, method, requestHeaders }) as Record<
      string,
      string
    >;
  return { headers, loginCookies, request };
}

beforeEach(() => setLinkedServer(null));
afterEach(() => setLinkedServer(null));

describe("requests of the page", () => {
  it("gives the launch secret to the local backend only", () => {
    const { request } = harness();
    expect(request(`${LOCAL}/hosts`)["X-Termix-Launch"]).toBe("launch-secret");
    for (const url of [
      "http://127.0.0.1:30001/hosts",
      "https://termix.example/hosts",
      "http://127.0.0.1.evil.example:30005/",
    ]) {
      expect(request(url)["X-Termix-Launch"]).toBeUndefined();
    }
  });

  it("sends the kept login next to other cookies, once", () => {
    const { request } = harness("kept");
    expect(
      request("https://termix.example/", { cookie: "a=b; jwt=old" }),
    ).toMatchObject({
      cookie: "a=b; jwt=kept",
      "X-Electron-App": "true",
      "User-Agent": "Termix-Desktop/27.1.0",
    });
    expect(request("https://termix.example/").Cookie).toBe("jwt=kept");
    expect(harness().request("https://termix.example/").Cookie).toBeUndefined();
  });

  it("adds proxy headers for the linked server only", () => {
    setLinkedServer({
      origin: "https://termix.example",
      headers: [{ name: "CF-Access-Client-Id", value: "id" }],
    });
    const { request } = harness();
    expect(request("https://termix.example/x")["CF-Access-Client-Id"]).toBe(
      "id",
    );
    expect(
      request("https://other.example/x")["CF-Access-Client-Id"],
    ).toBeUndefined();
  });

  it("names a page to YouTube's player, which refuses to play without one", () => {
    const url = "https://www.youtube-nocookie.com/embed/abc";
    const { request } = harness();
    expect(request(url).Referer).toBe("https://termix.site/");
    expect(request(url, { Referer: "https://x/" }).Referer).toBe("https://x/");
  });
});

describe("answers to the page", () => {
  it("remembers login cookies and lets the page keep them", () => {
    const { headers, loginCookies } = harness();
    const answer = headers.forResponse({
      url: "https://termix.example/login",
      resourceType: "xhr",
      responseHeaders: {
        "set-cookie": ["jwt=a; Path=/; SameSite=Lax", "b=c"],
      },
    });
    expect(loginCookies.remember).toHaveBeenCalledTimes(2);
    expect(answer["set-cookie"]).toEqual([
      "jwt=a; Path=/; SameSite=None; Secure",
      "b=c; SameSite=None; Secure",
    ]);
    const plain = headers.forResponse({
      url: `${LOCAL}/login`,
      resourceType: "xhr",
      responseHeaders: { "Set-Cookie": "jwt=a" },
    });
    expect(plain["Set-Cookie"]).toEqual(["jwt=a; SameSite=None"]);
  });

  it("passes an answer without headers or cookies through", () => {
    const { headers } = harness();
    expect(
      headers.forResponse({ url: LOCAL, resourceType: "xhr" }),
    ).toBeUndefined();
    const responseHeaders = { "content-type": ["text/plain"] };
    expect(
      headers.forResponse({ url: LOCAL, resourceType: "xhr", responseHeaders }),
    ).toEqual({ "content-type": ["text/plain"] });
  });

  it("is on every request of the page's session", () => {
    const { headers } = harness();
    const webRequest = {
      onBeforeSendHeaders: vi.fn(),
      onHeadersReceived: vi.fn(),
    };
    headers.attach({ webRequest });
    const callback = vi.fn();
    webRequest.onBeforeSendHeaders.mock.calls[0][0](
      { url: LOCAL, method: "GET", requestHeaders: {} },
      callback,
    );
    expect(callback.mock.calls[0][0].requestHeaders["X-Electron-App"]).toBe(
      "true",
    );
    webRequest.onHeadersReceived.mock.calls[0][0](
      { url: LOCAL, resourceType: "xhr", responseHeaders: {} },
      callback,
    );
    expect(callback).toHaveBeenLastCalledWith({ responseHeaders: {} });
  });

  it("refuses a server page's service worker, which would blank its sign in", () => {
    const { headers } = harness();
    const webRequest = {
      onBeforeSendHeaders: vi.fn(),
      onHeadersReceived: vi.fn(),
    };
    headers.attach({ webRequest });
    const callback = vi.fn();
    webRequest.onBeforeSendHeaders.mock.calls[0][0](
      {
        url: "https://termix.example/sw.js",
        method: "GET",
        requestHeaders: { "Service-Worker": "script" },
      },
      callback,
    );
    expect(callback).toHaveBeenCalledWith({ cancel: true });
  });

  it("frames the linked server's sign in when its proxy sets its own frame rules", () => {
    const { headers } = harness();
    const answer = () =>
      headers.forResponse({
        url: "https://termix.example/",
        resourceType: "subFrame",
        frame: { top: { url: "app://termix/index.html" } },
        responseHeaders: {
          "Content-Security-Policy": ["frame-ancestors https://*.example"],
          "X-Frame-Options": ["SAMEORIGIN"],
        },
      });
    expect(answer()["X-Frame-Options"]).toBeDefined();
    setLinkedServer({ origin: "https://termix.example" });
    expect(answer()).toEqual({});
    setLinkedServer(null);
    // Before there is a link, the address being signed in to counts too.
    setSignInServer("https://termix.example/termix/");
    expect(answer()).toEqual({});
    setSignInServer(null);
    expect(answer()["X-Frame-Options"]).toBeDefined();
  });
});
