import { afterEach, describe, expect, it } from "vitest";
import { SUDO_PRELUDE } from "../../../features/docker/docker-cli.js";
import { startServer, sshHost, type TestServer } from "./server.js";

const QNAP = "/share/CACHEDEV1_DATA/.qpkg/container-station/bin/docker";

let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const connect = (s: TestServer) =>
  s.request("POST", "/ssh/connect", { body: { sessionId: "s1", hostId: 7 } });

const dockerCalls = (s: TestServer) =>
  s.client.commands.filter((c) =>
    / (?:ps|logs|stats|start|--version)\b/.test(c),
  );

describe("docker CLI path per host", () => {
  it("calls the saved path for every command", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "dockerPath", QNAP);
    await connect(server);
    await server.request("GET", "/validate/s1");
    await server.request("GET", "/containers/s1");
    server.client.reply(/ logs abc123/, { stdout: "x\n" });
    await server.request("GET", "/containers/s1/abc123/logs");
    const calls = dockerCalls(server);
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const call of calls) expect(call).toContain(`'${QNAP}' `);
  });

  it("ignores a path with shell characters and says so", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "dockerPath", "/bin/x;id");
    const connected = await connect(server);
    expect(connected.body.connectionLogs).toContainEqual(
      expect.objectContaining({ type: "warning" }),
    );
    await server.request("GET", "/containers/s1");
    expect(server.client.commands.at(-1)).toMatch(/ docker ps -a/);
    expect(server.client.commands.join("\n")).not.toContain("x;id");
  });

  it("uses the path for the background summary too", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "dockerPath", QNAP);
    await server.request("GET", "/summary");
    expect(
      server.client.commands.filter((c) => c.includes(" ps -a --format")),
    ).toEqual([expect.stringContaining(`'${QNAP}' ps -a`)]);
  });
});

describe("docker through sudo", () => {
  it("sends the saved sudo password on stdin, never on the command line", async () => {
    server = await startServer();
    server.mock.ctx.ssh.resolveHost = async () =>
      sshHost(7, { sudoPassword: "sudo-pw" }) as never;
    await server.mock.ctx.settings.setHost(7, "dockerSudo", "password");
    await connect(server);
    const list = await server.request("GET", "/containers/s1");
    expect(list.body).toEqual([expect.objectContaining({ id: "abc123" })]);

    const index = server.client.commands.findLastIndex((c) =>
      c.includes(" ps -a --format"),
    );
    const command = server.client.commands[index];
    expect(command.startsWith(SUDO_PRELUDE)).toBe(true);
    expect(command).toContain("sudo -n env PATH=");
    expect(server.client.commands.join("\n")).not.toContain("sudo-pw");
    expect(server.client.streams[index].written[0]).toBe("sudo-pw\n");
  });

  it("uses sudo -n with no password for passwordless sudo", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "dockerSudo", "passwordless");
    await connect(server);
    await server.request("GET", "/containers/s1");
    const index = server.client.commands.length - 1;
    expect(server.client.commands[index]).toMatch(/^sudo -n env PATH=/);
    expect(server.client.streams[index].written).toEqual([]);
  });

  it("runs directly by default", async () => {
    server = await startServer();
    await connect(server);
    await server.request("GET", "/containers/s1");
    expect(server.client.commands.join("\n")).not.toContain("sudo");
  });

  it("says when sudo refuses", async () => {
    server = await startServer();
    await server.mock.ctx.settings.setHost(7, "dockerSudo", "passwordless");
    server.client.reply(/--version/, {
      code: 1,
      stderr: "sudo: a password is required",
    });
    await connect(server);
    const validation = await server.request("GET", "/validate/s1");
    expect(validation.body).toMatchObject({
      available: false,
      code: "SUDO_FAILED",
    });
  });
});
