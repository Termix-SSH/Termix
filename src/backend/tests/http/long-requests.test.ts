import http from "node:http";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { allowLongRequests } from "../../http/long-requests.js";

/** Sends headers and part of a body slowly. True when the server cut it. */
async function isCut(prepare: (server: http.Server) => void) {
  const server = http.createServer(
    { connectionsCheckingInterval: 50 },
    (req, res) => {
      req.resume();
      req.on("end", () => res.end("ok"));
    },
  );
  // What Node does after 5 minutes, sooner.
  server.requestTimeout = 200;
  server.headersTimeout = 100;
  prepare(server);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const socket = net.connect((server.address() as AddressInfo).port);
  let answer = "";
  socket.on("data", (part) => (answer += part));
  socket.on("error", () => {});
  socket.write("PUT / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\n12345");
  await new Promise((resolve) => setTimeout(resolve, 600));
  socket.write("67890");
  await new Promise((resolve) => setTimeout(resolve, 100));
  socket.destroy();
  server.closeAllConnections();
  server.close();
  return !answer.includes("200 OK");
}

it("lets a slow body finish", async () => {
  expect(await isCut(() => {})).toBe(true);
  expect(await isCut(allowLongRequests)).toBe(false);
});

it("is on for every server the app starts", () => {
  const code = readFileSync(
    fileURLToPath(new URL("../../database/database.ts", import.meta.url)),
    "utf8",
  );
  const servers = code.match(/https?\.createServer\(/g) ?? [];
  expect(code.match(/allowLongRequests\(\w+\);/g)).toHaveLength(servers.length);
});
