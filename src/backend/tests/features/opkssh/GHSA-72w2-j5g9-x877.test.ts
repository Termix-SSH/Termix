import http from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PROVIDERS_CONFIG,
  fakeSocket,
  startServer,
  type TestServer,
} from "./helpers.js";

/** The sign in page only ever talks to the OPKSSH process it belongs to. */

let server: TestServer | null = null;
const listeners: http.Server[] = [];

afterEach(async () => {
  await server?.close();
  server = null;
  for (const listener of listeners.splice(0)) listener.close();
});

async function listen(name: string, hits: string[]) {
  const listener = http.createServer((req, res) => {
    hits.push(`${name} ${req.method} ${req.url}`);
    res.end(name);
  });
  listeners.push(listener);
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  return (listener.address() as AddressInfo).port;
}

/** Sends the path as it is, which fetch would clean up first. */
const raw = (url: string, target: string) =>
  new Promise<string>((resolve, reject) => {
    const { hostname, port, pathname } = new URL(url);
    http
      .request(
        { hostname, port, path: pathname.replace(/\/$/, "") + target },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve(body));
        },
      )
      .on("error", reject)
      .end();
  });

const encoded = (id: string) =>
  `%${id.charCodeAt(0).toString(16)}${id.slice(1)}`;

describe("a path that names the sign in twice", () => {
  it.each(["chooser", "callback"])("%s stays on OPKSSH", async (route) => {
    const hits: string[] = [];
    const own = await listen("own", hits);
    const other = await listen("other", hits);
    server = await startServer();
    await fs.writeFile(
      path.join(server.dataDir, "config.yml"),
      PROVIDERS_CONFIG,
    );
    const { socket, sent } = fakeSocket();
    await server.provider().startInteraction!({
      userId: "user-1",
      hostId: 7,
      host: { name: "box", ip: "10.0.0.7", username: "root" },
      socket: socket as never,
      requestOrigin: "https://termix.test",
      payload: {},
    });
    server.processes[0].emitStderr(
      `listening on http://localhost:${own}/\nOpening browser to http://localhost:${own}/chooser\n`,
    );
    const id = String(sent.find((m) => m.type === "opkssh_status")?.requestId);
    const base = server.feature.url;
    await raw(
      base,
      `/${route}/${encoded(id)}/${route}/${id}@127.0.0.1:${other}/secret`,
    );
    await raw(base, `/${route}/${encoded(id)}/${route}/${id}0/x`);
    expect(hits.filter((hit) => hit.startsWith("other"))).toEqual([]);

    hits.length = 0;
    await raw(base, `/${route}/${id}/logo.svg?v=1`);
    expect(hits).toEqual(["own GET /logo.svg?v=1"]);
  });
});
