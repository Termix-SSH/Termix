import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TunnelConnection } from "../../../features/tunnels/types.js";
import { host, startServer, type TestServer } from "./helpers";

/** Someone a host is shared with can not point its autostart at another host. */

let server: TestServer;

const tunnel = (overrides: Record<string, unknown> = {}): TunnelConnection =>
  ({
    scope: "s2s",
    mode: "local",
    sourcePort: 8080,
    endpointHost: "vault",
    endpointPort: 5432,
    maxRetries: 3,
    retryInterval: 10,
    autoStart: true,
    ...overrides,
  }) as TunnelConnection;

beforeEach(async () => {
  server = await startServer({
    hosts: {
      "user-1": [host(), host({ id: 8, name: "vault", ip: "10.0.0.8" })],
      "user-2": [host()],
    },
  });
  server.db.sqlite.exec("INSERT INTO ssh_data (id) VALUES (7)");
});
afterEach(() => server.close());

const save = (user: string, connections: unknown[]) =>
  server.request("PUT", "/saved/7", { user, body: { connections } });

describe("saving the tunnels of a shared host", () => {
  it("refuses an editor's new autostart through another host", async () => {
    expect((await save("user-2", [tunnel()])).status).toBe(403);
    expect(
      (await save("user-2", [tunnel({ mode: "remote", endpointHost: "8" })]))
        .status,
    ).toBe(403);
    expect((await server.request("GET", "/saved")).body).toEqual([]);
  });

  it("refuses an editor changing where the owner's goes", async () => {
    expect((await save("user-1", [tunnel()])).status).toBe(200);
    expect(
      (await save("user-2", [tunnel({ targetHost: "10.0.0.9" })])).status,
    ).toBe(403);
  });

  it("lets an editor keep, drop and add what stays on the host", async () => {
    await save("user-1", [tunnel()]);
    expect(
      (
        await save("user-2", [
          tunnel({ maxRetries: 9 }),
          tunnel({ sourcePort: 9000, endpointHost: "" }),
          tunnel({ sourcePort: 9001, autoStart: false }),
        ])
      ).status,
    ).toBe(200);
    expect((await save("user-2", [])).status).toBe(200);
  });
});

describe("saving them as a host setting, like older clients do", () => {
  const validate = (user: string, connections: unknown[]) => {
    server.mock.setActor(user);
    return server.mock.validateSettings(
      "host",
      { tunnelConnections: connections },
      { hostId: 7 },
    );
  };

  it("holds an editor to the same rule and leaves the owner alone", async () => {
    expect(await validate("user-2", [tunnel()])).toHaveProperty(
      "tunnelConnections",
    );
    expect(await validate("user-1", [tunnel()])).toEqual({});
  });
});
