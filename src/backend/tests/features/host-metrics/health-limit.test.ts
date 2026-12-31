import { afterEach, expect, it } from "vitest";
import { startServer, type TestServer } from "./server.js";

let server: TestServer | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

it("saves up to 100 health checks", async () => {
  server = await startServer();
  const save = (count: number) =>
    server!.request("POST", "/host-metrics/managers/health/7/config", {
      body: {
        checks: Array.from({ length: count }, (_, i) => ({
          id: `c${i}`,
          name: "Web",
          type: "tcp",
          target: "localhost",
          port: 80,
        })),
        intervalSeconds: 60,
      },
    });
  expect((await save(100)).status).toBe(200);
  expect((await save(101)).status).toBe(400);
});
