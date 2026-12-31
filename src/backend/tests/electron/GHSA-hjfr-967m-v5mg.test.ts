import http from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  waitForExternalLogin,
} = require("../../../../electron/external-login.cjs");

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** What a browser sends: dest names where the answer goes. */
function request(port: number, token: string, dest: string): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get(
        {
          host: "127.0.0.1",
          port,
          path: `/oidc-callback?success=true&token=${token}`,
          headers: { "Sec-Fetch-Dest": dest },
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      )
      .on("error", reject);
  });
}

it("takes the login only from the browser's own page, not from a request another page makes", async () => {
  const port = await freePort();
  const statuses: number[] = [];
  const result = await waitForExternalLogin({
    port,
    openBrowser: async () => {
      for (const dest of ["empty", "image", "iframe", "script"]) {
        statuses.push(await request(port, "theirs", dest));
      }
      statuses.push(await request(port, "mine", "document"));
    },
  });
  expect(result).toEqual({ success: true, token: "mine" });
  expect(statuses.slice(0, 4)).toEqual([404, 404, 404, 404]);
});
