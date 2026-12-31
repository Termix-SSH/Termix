import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { loginReturnFor } from "../../features/sso/browser-binding.js";

const require = createRequire(import.meta.url);
const {
  waitForExternalLogin,
} = require("../../../../electron/external-login.cjs");

const STATE = "a1".repeat(24);

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const get = (port: number, query: string) =>
  new Promise<number>((resolve, reject) => {
    http
      .get(
        { host: "127.0.0.1", port, path: `/oidc-callback${query}` },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      )
      .on("error", reject);
  });

const login = async (state: string | undefined, queries: string[]) => {
  const port = await freePort();
  const statuses: number[] = [];
  const result = await waitForExternalLogin({
    port,
    state,
    openBrowser: async () => {
      for (const query of queries) statuses.push(await get(port, query));
    },
  });
  return { result, statuses };
};

it("keeps waiting for the answer to its own login", async () => {
  const { result, statuses } = await login(STATE, [
    "?success=true&token=theirs",
    `?success=true&token=theirs&state=${"b2".repeat(24)}`,
    "?second_factor=1&temp_token=theirs",
    "?error=theirs",
    `?success=true&token=mine&state=${STATE}`,
  ]);
  expect(result).toEqual({ success: true, token: "mine" });
  expect(statuses.slice(0, 4)).toEqual([404, 404, 404, 404]);
});

it("is not ended by a request that holds no answer", async () => {
  // A server before 27.1 sends no state back.
  const { result } = await login(undefined, [
    "",
    "?success=true",
    "?second_factor=1",
    "?success=true&token=mine",
  ]);
  expect(result).toEqual({ success: true, token: "mine" });
});

it("gets the state back from the server", () => {
  const start = (query: Record<string, string>) =>
    loginReturnFor({ query, headers: {} } as never, "https://termix.test")
      .returnTo;
  const desktopCallbackPort = "17840";
  expect(start({ desktopCallbackPort, desktopCallbackState: STATE })).toBe(
    `http://localhost:17840/oidc-callback?state=${STATE}`,
  );
  expect(start({ desktopCallbackPort })).toBe(
    "http://localhost:17840/oidc-callback",
  );
  expect(() =>
    start({ desktopCallbackPort, desktopCallbackState: "x&token=1" }),
  ).toThrow();
});
