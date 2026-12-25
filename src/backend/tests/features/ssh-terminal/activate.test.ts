import { afterEach, describe, expect, it } from "vitest";
import { hostImportNormalizer } from "../../../features/ssh-terminal/host-import.js";
import type {
  LiveSessionsV1,
  TerminalHistoryV1,
} from "../../../features/ssh-terminal/services.js";
import { startServer, type TestServer } from "./helpers";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

describe("ssh-terminal activate", () => {
  it("serves the terminal socket", async () => {
    server = await startServer();
    expect(server.mock.wsRoutes).toMatchObject([
      { path: "/terminal", raw: false },
      { path: "/local-terminal", raw: false },
    ]);
  });

  it("provides sessions.live as ssh and terminal.history", async () => {
    server = await startServer({
      hosts: [
        {
          id: 1,
          userId: "user-1",
          name: "h1",
          ip: "10.0.0.1",
          port: 22,
          username: "root",
          tags: null,
          folder: null,
          authType: "password",
        },
      ],
    });
    const live = server.mock.services.get(
      "sessions.live#ssh",
    ) as LiveSessionsV1;
    expect(live.getSession("missing")).toBeNull();
    expect(live.listForUser("user-1")).toEqual([]);
    expect(live.write("missing", "ls\r")).toBe(false);
    expect(live.idleTimeoutMinutes()).toBe(30);

    await server.request("POST", "/command-history", {
      body: { hostId: 1, command: "df -h" },
    });
    const history = server.mock.services.get(
      "terminal.history",
    ) as TerminalHistoryV1;
    const listed = await server.mock.actAs("user-1", () => history.list(1, 10));
    expect(listed.map((entry) => entry.command)).toEqual(["df -h"]);
  });

  it("keeps a plugin caller to its own actor's sessions", async () => {
    server = await startServer();
    const live = server.mock.services.get(
      "sessions.live#ssh",
    ) as LiveSessionsV1;
    const other = await server.mock.actAs("user-2", async () =>
      live.listForUser("user-1"),
    );
    expect(other).toEqual([]);
  });

  it("uses the admin session timeout for detached sessions", async () => {
    server = await startServer({ settings: { sessionTimeoutMinutes: 90 } });
    const live = server.mock.services.get(
      "sessions.live#ssh",
    ) as LiveSessionsV1;
    expect(live.idleTimeoutMinutes()).toBe(90);
  });

  it("offers a host import normalizer", async () => {
    server = await startServer();
    expect(
      await server.mock.ctx.registry.consume(
        "ssh-terminal.hostImportNormalizer",
      ),
    ).toBe(hostImportNormalizer);
  });
});

describe("host import", () => {
  it("carries the terminal switches of an imported host", () => {
    expect(hostImportNormalizer({ name: "web" })).toBeNull();
    expect(
      hostImportNormalizer({
        enableTerminal: false,
        enableCommandHistory: true,
      }),
    ).toEqual({ enableTerminal: false, enableCommandHistory: true });
  });
});
