import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  waitForExternalLogin,
  isExternalLoginUrl,
  isCallbackPort,
} = require("../../../../electron/external-login.cjs");

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A connection of its own, fetch may pick one the server just closed. */
function get(host: string, port: number, path: string) {
  return new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const url = `http://${host}:${port}${path}`;
    http
      .get(url, { agent: false }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (text) => (body += text));
        response.on("end", () =>
          resolve({ status: response.statusCode, body }),
        );
      })
      .on("error", reject);
  });
}

describe("waitForExternalLogin", () => {
  it("answers on 127.0.0.1, the address a browser may send localhost to", async () => {
    const port = await freePort();
    const openBrowser = vi.fn(async () => {
      await get("127.0.0.1", port, "/oidc-callback?success=true&token=abc");
    });
    const result = await waitForExternalLogin({ port, openBrowser });
    expect(openBrowser).toHaveBeenCalledOnce();
    expect(result).toEqual({ success: true, token: "abc" });
  });

  it("answers a broken path instead of failing on it", async () => {
    const port = await freePort();
    const openBrowser = vi.fn(async () => {
      expect((await get("127.0.0.1", port, "//")).status).toBe(404);
      await get("127.0.0.1", port, "/oidc-callback?success=true&token=abc");
    });
    expect(await waitForExternalLogin({ port, openBrowser })).toEqual({
      success: true,
      token: "abc",
    });
  });

  it("answers on ::1 too", async () => {
    const port = await freePort();
    const result = await waitForExternalLogin({
      port,
      openBrowser: () =>
        get("[::1]", port, "/oidc-callback?error=registration_disabled").catch(
          // No IPv6 on this machine: the other family still answers.
          () =>
            get(
              "127.0.0.1",
              port,
              "/oidc-callback?error=registration_disabled",
            ),
        ),
    });
    expect(result).toEqual({ success: false, error: "registration_disabled" });
  });

  it("still shows the page when the tab is reloaded after the result", async () => {
    const port = await freePort();
    await waitForExternalLogin({
      port,
      openBrowser: () =>
        get("127.0.0.1", port, "/oidc-callback?success=true&token=a"),
      graceMs: 2000,
    });
    const again = await get(
      "127.0.0.1",
      port,
      "/oidc-callback?success=true&token=a",
    );
    expect(again.status).toBe(200);
    expect(again.body).toContain("Authentication successful!");
  });

  it("passes a second factor step through", async () => {
    const port = await freePort();
    const result = await waitForExternalLogin({
      port,
      openBrowser: () =>
        get(
          "127.0.0.1",
          port,
          "/oidc-callback?second_factor=1&temp_token=t1&second_factors=totp",
        ),
    });
    expect(result).toEqual({
      success: false,
      secondFactor: true,
      tempToken: "t1",
      factors: "totp",
    });
  });

  it("ends an earlier sign-in when a new one starts", async () => {
    const first = waitForExternalLogin({
      port: await freePort(),
      openBrowser: () => {},
    });
    const port = await freePort();
    const second = waitForExternalLogin({
      port,
      openBrowser: () =>
        get("127.0.0.1", port, "/oidc-callback?success=true&token=b"),
    });
    await expect(first).resolves.toMatchObject({ success: false });
    await expect(second).resolves.toEqual({ success: true, token: "b" });
  });

  it("gives up after the timeout", async () => {
    const result = await waitForExternalLogin({
      port: await freePort(),
      openBrowser: () => {},
      timeoutMs: 50,
    });
    expect(result).toEqual({
      success: false,
      error: "External login timed out",
    });
  });

  it("fails without opening the browser when no address can listen", async () => {
    const { EventEmitter } = await import("node:events");
    const http = {
      createServer: () => {
        const server = new EventEmitter() as EventEmitter & {
          listen: () => void;
          close: () => void;
        };
        server.listen = () =>
          setTimeout(() => server.emit("error", new Error("EADDRINUSE")), 0);
        server.close = () => {};
        return server;
      },
    };
    const openBrowser = vi.fn();
    const result = await waitForExternalLogin({
      http,
      port: 17848,
      openBrowser,
    });
    expect(result).toEqual({ success: false, error: "EADDRINUSE" });
    expect(openBrowser).not.toHaveBeenCalled();
  });
});

describe("checks", () => {
  it("only opens web pages and listens on unprivileged ports", () => {
    expect(isExternalLoginUrl("https://idp.example/auth")).toBe(true);
    expect(isExternalLoginUrl("file:///c:/x")).toBe(false);
    expect(isCallbackPort(17848)).toBe(true);
    expect(isCallbackPort(80)).toBe(false);
  });
});
