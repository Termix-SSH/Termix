import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../crypto/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
const certs = vi.hoisted(() => ({ applyCertificateAuth: vi.fn() }));
vi.mock("../../../hosts/ssh-certs.js", () => certs);

import { AUTH_TIMEOUT_MS } from "../../../features/opkssh/auth-session.js";
import { isBuiltInFeatureId } from "../../../features/list.js";
import { sealForPlugin } from "../../../plugins/plugin-seal.js";
import {
  HOST,
  LEGACY_DDL,
  PROVIDERS_CONFIG,
  env,
  fakeSocket,
  startServer,
  type TestServer,
} from "./helpers.js";

const KEY = `-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAA
-----END OPENSSH PRIVATE KEY-----`;
const CERT = "ssh-ed25519-cert-v01@openssh.com AAAAC3NzaC1lZDI1NTE5";

let server: TestServer | null = null;

beforeEach(() => {
  certs.applyCertificateAuth.mockReset();
});

afterEach(async () => {
  await server?.close();
  server = null;
});

async function writeConfig(content = PROVIDERS_CONFIG) {
  await fs.writeFile(path.join(server!.dataDir, "config.yml"), content);
}

/** Starts a sign-in and returns its request id and what the socket saw. */
async function startSignIn(origin = "https://termix.test") {
  const socket = fakeSocket();
  await server!.provider().startInteraction!({
    userId: "user-1",
    hostId: 7,
    host: { name: "box", ip: "10.0.0.7", username: "root" },
    socket: socket.socket as never,
    requestOrigin: origin,
    payload: {},
  });
  return socket;
}

describe("adopting opkssh_tokens", () => {
  it("keeps the 2.8 rows and the unique index", async () => {
    server = await startServer({
      before: (sqlite) => {
        sqlite.exec(LEGACY_DDL);
        sqlite
          .prepare(
            "INSERT INTO opkssh_tokens (user_id, host_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
          )
          .run("user-1", 7, "cert", "key", "2099-01-01T00:00:00.000Z");
      },
    });
    const rows = server.sqlite.prepare("SELECT * FROM p_opkssh_tokens").all();
    expect(rows).toHaveLength(1);
    expect(() =>
      server!.sqlite
        .prepare(
          "INSERT INTO p_opkssh_tokens (user_id, host_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
        )
        .run("user-1", 7, "c", "k", "2099-01-01T00:00:00.000Z"),
    ).toThrow(/UNIQUE/);
    expect(
      server.sqlite
        .prepare("SELECT name FROM sqlite_master WHERE name = 'opkssh_tokens'")
        .get(),
    ).toBeUndefined();
  });

  it("creates the table on a fresh install", async () => {
    server = await startServer();
    expect(server.feature.applied).toEqual(["0001_adopt_opkssh_tokens"]);
    expect(
      server.sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE name = 'p_opkssh_tokens'",
        )
        .get(),
    ).toBeTruthy();
  });

  it("opens a certificate the plugin sealed", async () => {
    const sshCert = await sealForPlugin("opkssh", CERT);
    const privateKey = await sealForPlugin("opkssh", KEY);
    server = await startServer({
      before: (sqlite) => {
        sqlite.exec(LEGACY_DDL);
        sqlite
          .prepare(
            "INSERT INTO opkssh_tokens (user_id, host_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
          )
          .run("user-1", 7, sshCert, privateKey, "2099-01-01T00:00:00.000Z");
      },
    });
    expect((await server.request("GET", "/token/7")).body.exists).toBe(true);
    const config: Record<string, unknown> = {};
    expect(await server.provider().prepare(config, HOST, env())).toEqual({
      status: "ready",
    });
    expect(certs.applyCertificateAuth).toHaveBeenCalledWith(
      config,
      {},
      { privateKey: KEY, certificate: CERT },
      "root",
    );
  });
});

describe("the built-in opkssh feature", () => {
  it("registers the opkssh auth type under its plugin id", async () => {
    expect(isBuiltInFeatureId("opkssh")).toBe(true);
    server = await startServer();
    expect(server.provider()).toMatchObject({
      type: "opkssh",
      pluginId: "opkssh",
      interaction: "opkssh",
      supportsBackground: false,
      labelKey: "hosts.filterAuthOpkssh",
    });
  });

  it("fetches the binary on the first sign-in, not at start", async () => {
    server = await startServer();
    expect(server.binaries).toHaveLength(0);
    await writeConfig();
    await startSignIn();
    await startSignIn();
    expect(server.binaries).toHaveLength(1);
    expect(server.binaries[0].name).toMatch(/^opkssh-/);
  });

  it("ends running sign-ins when it stops", async () => {
    server = await startServer();
    await writeConfig();
    await startSignIn();
    await server.close();
    expect(server.processes[0].killed).toContain("SIGTERM");
    server = null;
  });
});

describe("the opkssh provider", () => {
  it("asks for a sign-in without a cached certificate", async () => {
    server = await startServer();
    const outcome = await server.provider().prepare({}, HOST, env());
    expect(outcome).toMatchObject({
      status: "interaction-required",
      interaction: "opkssh",
      flag: "requiresOPKSSHAuth",
    });
  });

  it("connects with the certificate a sign-in stored", async () => {
    server = await startServer();
    await writeConfig();
    await startSignIn();
    server.processes[0].emitStdout(`${KEY}\n${CERT}\n`);
    await vi.waitFor(() =>
      expect(
        server!.sqlite.prepare("SELECT * FROM p_opkssh_tokens").all(),
      ).toHaveLength(1),
    );

    const config: Record<string, unknown> = {};
    const outcome = await server.provider().prepare(config, HOST, env());
    expect(outcome).toEqual({ status: "ready" });
    expect(certs.applyCertificateAuth).toHaveBeenCalledWith(
      config,
      {},
      { privateKey: KEY, certificate: CERT },
      "root",
    );
    const row = server.sqlite
      .prepare("SELECT ssh_cert FROM p_opkssh_tokens")
      .get() as { ssh_cert: string };
    expect(row.ssh_cert).not.toContain("cert-v01");
  });

  it("treats a 2.8 row it cannot unseal as expired", async () => {
    server = await startServer({
      before: (sqlite) => {
        sqlite.exec(LEGACY_DDL);
        sqlite
          .prepare(
            "INSERT INTO opkssh_tokens (user_id, host_id, ssh_cert, private_key, expires_at) VALUES (?, ?, ?, ?, ?)",
          )
          .run("user-1", 7, "v2:old", "v2:old", "2099-01-01T00:00:00.000Z");
      },
    });
    const outcome = await server.provider().prepare({}, HOST, env());
    expect(outcome.status).toBe("interaction-required");
    expect(
      server.sqlite.prepare("SELECT * FROM p_opkssh_tokens").all(),
    ).toHaveLength(0);
  });

  it("forgets the certificate when the server refuses it", async () => {
    server = await startServer();
    await writeConfig();
    await startSignIn();
    server.processes[0].emitStdout(`${KEY}\n${CERT}\n`);
    await vi.waitFor(() =>
      expect(
        server!.sqlite.prepare("SELECT * FROM p_opkssh_tokens").all(),
      ).toHaveLength(1),
    );
    const followUp = server.provider().onAuthFailed!(HOST, env(), {
      error: new Error("All configured authentication methods failed"),
      retries: 0,
      canRetry: true,
      methodNotAvailable: false,
    });
    expect(followUp).toMatchObject({ status: "interaction-required" });
    await vi.waitFor(() =>
      expect(
        server!.sqlite.prepare("SELECT * FROM p_opkssh_tokens").all(),
      ).toHaveLength(0),
    );
  });
});

describe("the browser sign-in", () => {
  it("gives the browser sign-in five minutes, then times out", async () => {
    server = await startServer();
    await writeConfig();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const socket = await startSignIn();
      vi.advanceTimersByTime(AUTH_TIMEOUT_MS - 1000);
      expect(socket.sent.some((m) => m.type === "opkssh_timeout")).toBe(false);
      vi.advanceTimersByTime(1000);
      expect(socket.sent.some((m) => m.type === "opkssh_timeout")).toBe(true);
      expect(AUTH_TIMEOUT_MS).toBe(5 * 60 * 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("runs opkssh with the plugin's config and the public callback", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    const run = server.processes[0];
    expect(run.file).toMatch(/opkssh-/);
    expect(run.args).toContain(
      `--config-path=${path.join(server.dataDir, "config.yml")}`,
    );
    expect(run.args).toContain(
      "--remote-redirect-uri=https://termix.test/plugin-api/opkssh/callback",
    );

    server.processes[0].emitStderr(
      "Opening browser to http://localhost:4567/chooser\n",
    );
    const status = socket.sent.find((m) => m.type === "opkssh_status");
    expect(status).toMatchObject({
      stage: "chooser",
      url: expect.stringMatching(
        /^https:\/\/termix\.test\/plugin-api\/opkssh\/chooser\/[\w-]+$/,
      ),
    });
  });

  it("sends the browser to the provider when OPKSSH skips the chooser", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    // A default_provider makes OPKSSH open /login on its callback listener.
    server.processes[0].emitStdout(
      "Open your browser to: http://localhost:3000/login\n",
    );
    const status = socket.sent.find((m) => m.type === "opkssh_status");
    expect(status).toMatchObject({
      stage: "chooser",
      url: expect.stringMatching(
        /^https:\/\/termix\.test\/plugin-api\/opkssh\/chooser\/[\w-]+\/login$/,
      ),
    });
    expect(status).not.toHaveProperty("providers");

    const requestId = String(status?.requestId);
    const forwarded = await server.request("GET", "/callback?code=x&state=s", {
      user: "",
      headers: { cookie: `tmxp_opkssh_request_id=${requestId}` },
    });
    expect(forwarded.status).toBe(302);
    expect(forwarded.location).toBe(
      `/plugin-api/opkssh/callback/${requestId}?code=x&state=s`,
    );
  });

  it("hands the callback listener its state cookie under the real name", async () => {
    const seen: (string | undefined)[] = [];
    const listener = http.createServer((req, res) => {
      seen.push(req.headers.cookie);
      res.end("ok");
    });
    await new Promise<void>((resolve) =>
      listener.listen(0, "127.0.0.1", resolve),
    );
    const { port } = listener.address() as AddressInfo;
    try {
      server = await startServer();
      await writeConfig(PROVIDERS_CONFIG);
      const socket = await startSignIn();
      server.processes[0].emitStdout(
        `Open your browser to: http://localhost:${port}/login\n`,
      );
      const requestId = String(
        socket.sent.find((m) => m.type === "opkssh_status")?.requestId,
      );
      const response = await server.request(
        "GET",
        `/callback/${requestId}?code=x&state=s`,
        {
          user: "",
          headers: { cookie: "tmxp_opkssh_state=abc; tmxp_opkssh_pkce=p" },
        },
      );
      expect(response.status).toBe(200);
      expect(seen).toEqual(["state=abc; pkce=p"]);
    } finally {
      listener.close();
    }
  });

  it("writes a template and reports a missing config", async () => {
    server = await startServer();
    const socket = await startSignIn();
    expect(socket.sent[0]).toMatchObject({ type: "opkssh_config_error" });
    expect(
      await fs.readFile(path.join(server.dataDir, "config.yml"), "utf8"),
    ).toContain("OPKSSH Configuration");
    expect(server.processes).toHaveLength(0);
  });

  it("refuses redirect_uris that are not localhost", async () => {
    server = await startServer();
    await writeConfig(
      `${PROVIDERS_CONFIG}    redirect_uris:\n      - https://termix.example/plugin-api/opkssh/callback\n`,
    );
    const socket = await startSignIn();
    expect(socket.sent[0]).toMatchObject({ type: "opkssh_config_error" });
    expect(String(socket.sent[0].error)).toMatch(/must only contain localhost/);
  });

  it("says why opkssh exited instead of just its exit code", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    const child = server.processes[0];
    child.emitStderr(
      "Error: invalid provider issuer value. Expected issuer to start with 'https://'\n",
    );
    child.exit(1);
    await vi.waitFor(() =>
      expect(socket.sent.find((m) => m.type === "opkssh_error")).toMatchObject({
        error:
          "OPKSSH could not sign in: invalid provider issuer value. Expected issuer to start with 'https://'",
      }),
    );
  });

  it("says why when OPKSSH stops before a certificate", async () => {
    server = await startServer();
    await writeConfig();
    const refused = await startSignIn();
    server.processes[0].emitStderr("error logging in: access denied\n");
    await vi.waitFor(() =>
      expect(refused.sent.at(-1)).toMatchObject({
        type: "opkssh_error",
        error: "error logging in: access denied",
      }),
    );

    const quiet = await startSignIn();
    server.processes[1].exit(0);
    await vi.waitFor(() =>
      expect(quiet.sent.at(-1)).toMatchObject({
        type: "opkssh_error",
        error: "OPKSSH ended without a certificate",
      }),
    );
  });

  it("starts nothing for a terminal that closed during the download", async () => {
    server = await startServer();
    await writeConfig();
    const socket = fakeSocket();
    const starting = server.provider().startInteraction!({
      userId: "user-1",
      hostId: 7,
      host: { name: "box", ip: "10.0.0.7", username: "root" },
      socket: {
        ...socket.socket,
        on: (_event: "close", listener: () => void) => listener(),
      } as never,
      requestOrigin: "https://termix.test",
      payload: {},
    });
    await starting;
    expect(server.processes).toHaveLength(0);
  });

  it("kills the process when the terminal goes away", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    socket.close();
    await vi.waitFor(() =>
      expect(server!.processes[0].killed).toContain("SIGTERM"),
    );
  });
});

describe("routes", () => {
  it("reports and forgets a cached certificate", async () => {
    server = await startServer();
    expect((await server.request("GET", "/token/7")).body).toEqual({
      exists: false,
    });
    await writeConfig();
    await startSignIn();
    server.processes[0].emitStdout(`${KEY}\n${CERT}\n`);
    await vi.waitFor(async () =>
      expect((await server!.request("GET", "/token/7")).body.exists).toBe(true),
    );
    expect((await server.request("DELETE", "/token/7")).status).toBe(200);
    expect((await server.request("GET", "/token/7")).body.exists).toBe(false);
  });

  it("never answers with the key or the certificate", async () => {
    server = await startServer();
    await writeConfig();
    await startSignIn();
    server.processes[0].emitStdout(`${KEY}\n${CERT}\n`);
    await vi.waitFor(async () =>
      expect((await server!.request("GET", "/token/7")).body.exists).toBe(true),
    );
    const status = await server.request("GET", "/token/7");
    expect(Object.keys(status.body).sort()).toEqual([
      "email",
      "exists",
      "expiresAt",
    ]);
  });

  it("refuses a host the user cannot reach, and anonymous callers", async () => {
    server = await startServer();
    expect((await server.request("GET", "/token/99")).status).toBe(404);
    expect((await server.request("GET", "/token/7", { user: "" })).status).toBe(
      401,
    );
  });

  it("forwards the identity provider's callback to the sign-in it belongs to", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    server.processes[0].emitStderr(
      "Opening browser to http://localhost:4567/chooser\n",
    );
    const requestId = String(
      socket.sent.find((m) => m.type === "opkssh_status")?.requestId,
    );
    const cookie = { cookie: `tmxp_opkssh_request_id=${requestId}` };

    // OPKSSH's callback listener is not up yet.
    expect(
      (
        await server.request("GET", "/callback?code=x", {
          user: "",
          headers: cookie,
        })
      ).status,
    ).toBe(503);

    server.processes[0].emitStderr("listening on http://127.0.0.1:5555/\n");
    const forwarded = await server.request("GET", "/callback?code=x&state=s", {
      user: "",
      headers: cookie,
    });
    expect(forwarded.status).toBe(302);
    expect(forwarded.location).toBe(
      `/plugin-api/opkssh/callback/${requestId}?code=x&state=s`,
    );

    expect(
      (await server.request("GET", "/callback?code=x", { user: "" })).status,
    ).toBe(401);
  });

  it("answers an unknown sign-in with a not-found page", async () => {
    server = await startServer();
    const response = await server.request("GET", "/chooser/nope", { user: "" });
    expect(response.status).toBe(404);
    expect(String(response.body)).toContain(
      "This authentication session has expired",
    );
  });
});

describe("the chooser proxy", () => {
  async function listen(handler: http.RequestListener) {
    const listener = http.createServer(handler);
    await new Promise<void>((resolve) =>
      listener.listen(0, "127.0.0.1", resolve),
    );
    return {
      port: (listener.address() as AddressInfo).port,
      close: () => new Promise<void>((done) => listener.close(() => done())),
    };
  }

  async function chooserFor(port: number) {
    await writeConfig();
    const socket = await startSignIn();
    server!.processes[0].emitStderr(
      `Opening browser to http://localhost:${port}/chooser\n`,
    );
    return String(
      socket.sent.find((m) => m.type === "opkssh_status")?.requestId,
    );
  }

  it("keeps Termix's session and keys away from OPKSSH", async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const upstream = await listen((req, res) => {
      seen.push(req.headers);
      res.setHeader("content-type", "text/html");
      res.end(
        '<html><body><a href="/select?op=google">Google</a></body></html>',
      );
    });
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      const response = await server.request("GET", `/chooser/${requestId}`, {
        user: "",
        headers: {
          cookie: "jwt=secret; tmxp_opkssh_state=abc",
          authorization: "Bearer secret",
          "x-api-key": "tmx_secret",
        },
      });
      expect(response.status).toBe(200);
      expect(seen[0].authorization).toBeUndefined();
      expect(seen[0]["x-api-key"]).toBeUndefined();
      expect(seen[0].cookie).toBe("state=abc");
      expect(String(response.body)).toContain(
        `/plugin-api/opkssh/chooser/${requestId}/select`,
      );
    } finally {
      await upstream.close();
    }
  });

  it("passes a form on, keeps every cookie and follows no redirect", async () => {
    let received = "";
    const upstream = await listen((req, res) => {
      if (req.url === "/moved") throw new Error("followed the redirect");
      req.on("data", (chunk) => (received += chunk));
      req.on("end", () => {
        res.writeHead(302, {
          location: "/moved",
          "set-cookie": ["a=1; Path=/", "b=2; Path=/"],
        });
        res.end();
      });
    });
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      const response = await fetch(
        `${server.feature.url}/chooser/${requestId}/form`,
        {
          method: "POST",
          redirect: "manual",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "accept-encoding": "gzip",
          },
          body: "op=google&x=1",
        },
      );
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toContain(
        `/chooser/${requestId}/moved`,
      );
      expect(received).toBe("op=google&x=1");
      const cookies = response.headers.getSetCookie().join("\n");
      expect(cookies).toContain("tmxp_opkssh_a=1");
      expect(cookies).toContain("tmxp_opkssh_b=2");
    } finally {
      await upstream.close();
    }
  });

  it("follows a picked provider to its own address", async () => {
    const upstream = await listen((req, res) => {
      const next = req.url?.startsWith("/select/?op=google")
        ? "/start"
        : "https://accounts.google.com/auth?state=st4te";
      res.writeHead(302, { location: next }).end();
    });
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      server.processes[0].emitStderr("listening on http://127.0.0.1:5555/\n");
      const picked = await server.request(
        "GET",
        `/chooser/${requestId}/select?op=https%3A%2F%2Faccounts.google.com`,
        { user: "" },
      );
      expect(picked.status).toBe(302);
      expect(picked.location).toBe(
        "https://accounts.google.com/auth?state=st4te",
      );
      // The state alone finds the sign-in, in a browser without the cookie.
      const back = await server.request("GET", "/callback?state=st4te&code=c", {
        user: "",
      });
      expect(back.location).toContain(`/callback/${requestId}?`);
    } finally {
      await upstream.close();
    }
  });

  it("sends a provider's local login through the proxy", async () => {
    const upstream = await listen((_req, res) => {
      res.writeHead(302, { location: "http://localhost:4999/login?a=1" }).end();
    });
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      const picked = await server.request(
        "GET",
        `/chooser/${requestId}/select?op=google`,
        { user: "" },
      );
      expect(picked.location).toBe(
        `/plugin-api/opkssh/chooser/${requestId}/login?a=1`,
      );
    } finally {
      await upstream.close();
    }
  });

  it("explains a provider that gives no address, without OPKSSH's text", async () => {
    const upstream = await listen((_req, res) => res.end("inner detail"));
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      const picked = await server.request(
        "GET",
        `/chooser/${requestId}/select?op=google`,
        { user: "" },
      );
      expect(picked.status).toBe(502);
      expect(String(picked.body)).toContain("redirect_uris");
      expect(String(picked.body)).not.toContain("inner detail");
    } finally {
      await upstream.close();
    }
  });

  it("ends both ways back from the provider on the Termix page", async () => {
    let status = 200;
    const upstream = await listen((_req, res) => {
      res.statusCode = status;
      res.end("You may now close this window");
    });
    try {
      server = await startServer();
      const requestId = await chooserFor(upstream.port);
      server.processes[0].emitStderr(
        `listening on http://127.0.0.1:${upstream.port}/\n`,
      );
      for (const path of [
        `/callback/${requestId}?code=x`,
        `/chooser/${requestId}/login-callback?code=x`,
      ]) {
        status = 200;
        const good = await server.request("GET", path, { user: "" });
        expect(good.status).toBe(200);
        expect(String(good.body)).toContain("Signed in");
        status = 401;
        const bad = await server.request("GET", path, { user: "" });
        expect(bad.status).toBe(401);
        expect(String(bad.body)).toContain("Sign in failed");
      }
    } finally {
      await upstream.close();
    }
  });

  it("answers a dead listener with a page that hides the error", async () => {
    const upstream = await listen((_req, res) => res.end());
    const { port } = upstream;
    await upstream.close();
    server = await startServer();
    const requestId = await chooserFor(port);
    const response = await server.request("GET", `/chooser/${requestId}`, {
      user: "",
    });
    expect(response.status).toBe(500);
    expect(String(response.body)).toContain("Failed to load authentication");
    expect(String(response.body)).not.toMatch(/ECONNREFUSED|127\.0\.0\.1/);
  });

  it("refuses to cancel another user's sign-in", async () => {
    server = await startServer();
    await writeConfig();
    const socket = await startSignIn();
    server.processes[0].emitStderr(
      "Opening browser to http://localhost:4567/chooser\n",
    );
    const requestId = String(
      socket.sent.find((m) => m.type === "opkssh_status")?.requestId,
    );
    await server.provider().cancelInteraction!({ userId: "user-2", requestId });
    expect(server.processes[0].killed).toEqual([]);
    await server.provider().cancelInteraction!({ userId: "user-1", requestId });
    expect(server.processes[0].killed).toContain("SIGTERM");
  });
});
