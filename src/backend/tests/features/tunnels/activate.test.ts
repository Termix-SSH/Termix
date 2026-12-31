import { afterEach, describe, expect, it } from "vitest";

import { startServer, type TestServer } from "./helpers";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

describe("tunnels activate", () => {
  it("provides tunnels.access and serves the client relay socket", async () => {
    server = await startServer();
    const service = server.mock.services.get("tunnels.access") as Record<
      string,
      unknown
    >;
    for (const method of ["forward", "start", "stop", "status", "list"]) {
      expect(typeof service[method]).toBe("function");
    }
    expect(server.mock.wsRoutes).toMatchObject([
      { path: "/c2s/stream", raw: false },
    ]);
  });
});
