import { afterEach, describe, expect, it } from "vitest";
import type {
  PluginSshConnectOptions,
  PluginSshHost,
} from "../../../plugins/sdk/backend.js";
import { startServer, sshHost, type TestServer } from "./server.js";
import { FakeClient } from "./fake-ssh.js";
import { sendFailure } from "../../../features/shared/responses.js";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

async function connect(s: TestServer, sessionId = "s1", hostId = 7) {
  return s.request("POST", "/ssh/connect", { body: { sessionId, hostId } });
}

/** Swaps ctx.ssh.connect for one that runs `flow` against the prompt channel. */
function promptingConnect(
  s: TestServer,
  flow: (
    ask: NonNullable<PluginSshConnectOptions["prompt"]>["ask"],
  ) => Promise<void>,
) {
  s.mock.ctx.ssh.connect = (async (
    host: PluginSshHost,
    options?: PluginSshConnectOptions,
  ) => {
    await flow(options!.prompt!.ask);
    return {
      client: s.client as never,
      jumpClient: null,
      host,
      dispose: () => s.client.end(),
    };
  }) as never;
}

describe("docker routes", () => {
  it("refuses every route without docker.use", async () => {
    server = await startServer({ permissions: [] });
    const calls: Array<[string, string]> = [
      ["POST", "/ssh/connect"],
      ["POST", "/ssh/connect-totp"],
      ["POST", "/ssh/connect-browser-sign-in"],
      ["POST", "/ssh/disconnect"],
      ["POST", "/ssh/keepalive"],
      ["GET", "/ssh/status?sessionId=s1"],
      ["GET", "/validate/s1"],
      ["GET", "/containers/s1"],
      ["GET", "/containers/s1/abc"],
      ["POST", "/containers/s1/abc/start"],
      ["DELETE", "/containers/s1/abc/remove"],
      ["GET", "/containers/s1/abc/logs"],
      ["GET", "/containers/s1/abc/stats"],
      ["GET", "/stats/s1"],
    ];
    for (const [method, path] of calls) {
      const response = await server.request(method, path, {
        body: method === "GET" ? undefined : {},
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    }
  });

  it("refuses a host with Docker switched off", async () => {
    server = await startServer({ dockerOn: false });
    const response = await connect(server);
    expect(response.status).toBe(403);
    expect(response.body.code).toBe("DOCKER_DISABLED");
  });

  it("passes on that a connect waits for the second factor", async () => {
    server = await startServer();
    server.mock.ctx.ssh.connect = (async () => {
      throw Object.assign(new Error("Verify first"), {
        outcome: {
          status: "error",
          code: "access-required",
          message: "Verify first",
          requestTab: "connect-verify",
          requestKind: "verify",
        },
      });
    }) as never;
    const response = await connect(server);
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({
      error: "Verify first",
      code: "access-required",
      requestTab: "connect-verify",
      requestKind: "verify",
    });
  });

  it("answers 404 for a host the user cannot reach", async () => {
    server = await startServer();
    expect((await connect(server, "s1", 99)).status).toBe(404);
  });

  it("keeps the core-resolved host identity when using stored credentials", async () => {
    server = await startServer();
    const host = sshHost(7, { authType: "key", password: undefined });
    const originalConnect = server.mock.ctx.ssh.connect;
    server.mock.ctx.ssh.resolveHost = async () => host;
    server.mock.ctx.ssh.connect = (async (target, options) => {
      if (target !== host)
        throw new Error("Stored credential association lost");
      return originalConnect(target, options);
    }) as typeof originalConnect;
    const response = await connect(server);
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
  });

  it("applies explicit authentication overrides without changing the resolved host", async () => {
    server = await startServer();
    const host = sshHost(7, { authType: "key", password: undefined });
    server.mock.ctx.ssh.resolveHost = async () => host;
    const response = await server.request("POST", "/ssh/connect", {
      body: {
        sessionId: "override",
        hostId: 7,
        userProvidedPassword: "replacement",
      },
    });
    expect(response.status).toBe(200);
    expect(server.mock.sshConnections.at(-1)?.host).toMatchObject({
      authType: "password",
      password: "replacement",
    });
    expect(host.authType).toBe("key");
    expect(host.password).toBeUndefined();
  });

  it("connects, validates and manages containers on the session", async () => {
    server = await startServer();
    const connected = await connect(server);
    expect(connected.status).toBe(200);
    expect(connected.body.success).toBe(true);
    expect(server.mock.statusReports).toContainEqual({ hostId: 7, ok: true });

    const validation = await server.request("GET", "/validate/s1");
    expect(validation.body).toEqual({
      available: true,
      version: "27.1.1",
      runtime: "docker",
      features: {
        create: true,
        diskUse: true,
        buildCache: true,
        restartPolicy: true,
      },
    });

    const list = await server.request("GET", "/containers/s1");
    expect(list.body).toEqual([
      expect.objectContaining({ id: "abc123", name: "web", state: "running" }),
    ]);

    server.client.reply(/ start abc123$/, { stdout: "abc123" });
    const started = await server.request("POST", "/containers/s1/abc123/start");
    expect(started.status).toBe(200);
    expect(
      server.client.commands.some((c) => c.endsWith("docker start abc123")),
    ).toBe(true);

    server.client.reply(/ logs abc123/, { stdout: "line one\nline two\n" });
    const logs = await server.request(
      "GET",
      "/containers/s1/abc123/logs?tail=50&since=2026-01-01T00:00:00Z",
    );
    expect(logs.body).toEqual({
      success: true,
      logs: "line one\nline two\n",
      truncated: false,
    });
    expect(server.client.commands.at(-1)).toContain(
      "logs abc123 --tail 50 --since 2026-01-01T00:00:00Z 2>&1",
    );

    await server.request("GET", "/containers/s1/abc123/logs?tail=all");
    expect(server.client.commands.at(-1)).toContain("logs abc123 2>&1");

    server.client.reply(/ logs gone/, {
      stdout: "Error response from daemon: No such container: gone",
      code: 1,
    });
    const gone = await server.request("GET", "/containers/s1/gone/logs");
    expect(gone.status).toBe(404);

    server.client.reply(/ stats abc123/, {
      stdout:
        '{"cpu":"1.5%","memory":"10MiB / 1GiB","memoryPercent":"1%","netIO":"1kB / 2kB","blockIO":"0B / 0B","pids":"3"}',
    });
    const stats = await server.request("GET", "/containers/s1/abc123/stats");
    expect(stats.body).toMatchObject({
      cpu: "1.5%",
      memoryUsed: "10MiB",
      memoryLimit: "1GiB",
      netInput: "1kB",
      netOutput: "2kB",
    });

    server.client.reply(/ stats --no-stream/, {
      stdout:
        '{"id":"abc123","cpu":"2%","memory":"5MiB / 1GiB","memoryPercent":"0.5%","netIO":"0B / 0B","blockIO":"0B / 0B","pids":"1"}\n{"cpu":"bad"}\nnot json\n',
    });
    const all = await server.request("GET", "/stats/s1");
    expect(all.body).toEqual([
      expect.objectContaining({ id: "abc123", cpu: "2%", memoryUsed: "5MiB" }),
    ]);
    expect(server.client.commands.at(-1)).toContain('{"id":"{{.ID}}",');

    server.client.reply(/ rm abc123/, {
      code: 1,
      stderr: "Error: No such container: abc123",
    });
    const removed = await server.request(
      "DELETE",
      "/containers/s1/abc123/remove",
    );
    expect(removed.status).toBe(404);

    expect(
      (await server.request("POST", "/containers/s1/abc123/explode")).status,
    ).toBe(404);
    expect(
      (await server.request("GET", "/containers/s1/bad;id/logs")).status,
    ).toBe(400);

    await server.request("POST", "/ssh/disconnect", {
      body: { sessionId: "s1" },
    });
    const status = await server.request("GET", "/ssh/status?sessionId=s1");
    expect(status.body.connected).toBe(false);
  });

  it("uses Podman when the host says so", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "containerRuntime", "podman");
    await connect(server);
    await server.request("GET", "/containers/s1");
    expect(server.client.commands.at(-1)).toMatch(/ podman ps -a --format/);
  });

  it("keeps another user's session to its owner", async () => {
    server = await startServer();
    await connect(server);
    const response = await server.request("GET", "/containers/s1", {
      user: "user-2",
    });
    expect(response.status).toBe(400);
    const status = await server.request("GET", "/ssh/status?sessionId=s1", {
      user: "user-2",
    });
    expect(status.body.connected).toBe(false);
  });

  it("never replaces another user's session with the same id", async () => {
    server = await startServer();
    await connect(server);
    const taken = await server.request("POST", "/ssh/connect", {
      user: "user-2",
      body: { sessionId: "s1", hostId: 7 },
    });
    expect(taken.status).toBe(409);
    const status = await server.request("GET", "/ssh/status?sessionId=s1");
    expect(status.body.connected).toBe(true);
  });

  it("parks a TOTP prompt and re-asks after a wrong code", async () => {
    server = await startServer();
    promptingConnect(server, async (ask) => {
      let code = await ask({ kind: "totp", prompt: "Code:", retry: false });
      while (code !== "123456") {
        if (code === null) throw new Error("Cancelled");
        code = await ask({ kind: "totp", prompt: "Code:", retry: true });
      }
    });

    const first = await connect(server);
    expect(first.body).toMatchObject({ requires_totp: true, prompt: "Code:" });

    const pending = await server.request("GET", "/containers/s1");
    expect(pending.body.code).toBe("AUTH_PENDING");

    const wrong = await server.request("POST", "/ssh/connect-totp", {
      body: { sessionId: "s1", totpCode: "000000" },
    });
    expect(wrong.body).toMatchObject({ requires_totp: true, retry: true });

    const stranger = await server.request("POST", "/ssh/connect-totp", {
      user: "user-2",
      body: { sessionId: "s1", totpCode: "123456" },
    });
    expect(stranger.status).toBe(404);

    const right = await server.request("POST", "/ssh/connect-totp", {
      body: { sessionId: "s1", totpCode: "123456" },
    });
    expect(right.body).toMatchObject({ success: true, status: "success" });
    expect((await server.request("GET", "/containers/s1")).status).toBe(200);
  });

  it("continues a browser sign-in and refuses a code for it", async () => {
    server = await startServer();
    promptingConnect(server, async (ask) => {
      await ask({
        kind: "browser",
        id: "gateway",
        label: "Gateway",
        url: "https://gateway.example/login",
        code: "KEY",
        instructions: "",
      });
    });

    const first = await connect(server);
    expect(first.body).toMatchObject({
      requires_browser_sign_in: true,
      label: "Gateway",
      url: "https://gateway.example/login",
      code: "KEY",
    });
    const wrongKind = await server.request("POST", "/ssh/connect-totp", {
      body: { sessionId: "s1", totpCode: "1" },
    });
    expect(wrongKind.status).toBe(400);

    const done = await server.request("POST", "/ssh/connect-browser-sign-in", {
      body: { sessionId: "s1" },
    });
    expect(done.body.success).toBe(true);
  });

  it("asks for credentials when a host with no secret gets a password prompt", async () => {
    server = await startServer({
      mock: {
        sshHosts: [
          {
            id: 7,
            userId: "user-1",
            ip: "10.0.0.7",
            port: 22,
            username: "root",
            authType: "none",
          },
        ],
      },
    });
    promptingConnect(server, async (ask) => {
      const answer = await ask({
        kind: "input",
        prompt: "Password:",
        echo: false,
        isPush: false,
      });
      if (answer === null)
        throw new Error("All configured authentication methods failed");
    });

    const response = await connect(server);
    expect(response.body).toEqual({
      status: "auth_required",
      reason: "no_keyboard",
    });
  });

  it("never reports a failed login to core", async () => {
    const client = new FakeClient();
    server = await startServer({ client });
    server.mock.ctx.ssh.connect = (async () => {
      throw new Error("All configured authentication methods failed");
    }) as never;
    const response = await connect(server);
    expect(response.status).toBe(422);
    expect(server.mock.statusReports).toEqual([]);
  });

  it("detects a Windows host before the first command", async () => {
    const client = new FakeClient([
      // PowerShell has no ver, so only the call through cmd answers.
      [/^cmd \/c ver$/, { stdout: "Microsoft Windows [Version 10.0.26100]" }],
      [/--version/, { stdout: "Docker version 27.1.1, build abc" }],
    ]);
    server = await startServer({ client });
    expect((await connect(server)).status).toBe(200);
    await server.request("GET", "/validate/s1");
    const versionCommand = client.commands.find((c) => c.includes("--version"));
    expect(versionCommand).toBe("docker --version");
  });

  it("asks for the passphrase when the key is encrypted", async () => {
    server = await startServer();
    server.mock.ctx.ssh.connect = (async () => {
      throw new Error(
        "The SSH key is encrypted. Please enter the passphrase to unlock it.",
      );
    }) as never;
    const res = await connect(server);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("passphrase_required");
  });
});

describe("docker failure answers", () => {
  const fakeRes = () => {
    const out: { code?: number; body?: unknown; headersSent: boolean } = {
      headersSent: false,
    };
    return {
      out,
      res: {
        headersSent: false,
        status(code: number) {
          out.code = code;
          return { json: (body: unknown) => (out.body = body) };
        },
      },
    };
  };

  it("passes what the host said back as a 422", () => {
    const { out, res } = fakeRes();
    sendFailure(res, new Error("Error response from daemon: conflict"), "x");
    expect(out.code).toBe(422);
    expect(out.body).toEqual({ error: "Error response from daemon: conflict" });
  });

  it("answers a bug in Termix with a plain 500 and no error text", () => {
    const { out, res } = fakeRes();
    sendFailure(
      res,
      new TypeError("Cannot read properties of undefined"),
      "x",
      {
        success: false,
      },
    );
    expect(out.code).toBe(500);
    expect(out.body).toEqual({ success: false, error: "x" });
  });

  it("sends nothing once headers went out", () => {
    const { out, res } = fakeRes();
    sendFailure({ ...res, headersSent: true }, new Error("late"), "x");
    expect(out.code).toBeUndefined();
  });
});
