import { user } from "./helpers/client.ts";
import { onHost } from "./helpers/ssh.ts";
import { openTerminal, sshHost } from "./helpers/hosts.ts";
import { leavesNothingOpen } from "./helpers/server.ts";
import { Socket } from "./helpers/socket.ts";

const PATH = "/plugin-ws/ssh-terminal/terminal";

describe("terminal socket", () => {
  it("runs a command, resizes, answers pings and says where it is", async () => {
    const host = await sshHost();
    await leavesNothingOpen(async () => {
      const socket = await openTerminal(user(), host, {
        hostConfig: { ...host, instanceId: "e2e" },
      });
      expect((await socket.next("sessionCreated")).sessionId).toEqual(
        expect.any(String),
      );
      const shown = () =>
        socket.messages
          .filter((m) => m.type === "data")
          .map((m) => m.data)
          .join("");
      socket.send({ type: "input", data: "echo e2e-$((40+2)); stty size\r" });
      await socket.until("command output", () => shown().includes("e2e-42"));

      socket.send({ type: "resize", data: { cols: 101, rows: 33 } });
      await socket.next("resized");
      socket.send({ type: "input", data: "stty size\r" });
      await socket.until("new size", () => shown().includes("33 101"));

      socket.send({ type: "ping" });
      await socket.next("pong");
      socket.send({ type: "get_cwd" });
      expect((await socket.next("cwd")).path).toMatch(/^\//);

      const sessions = await user().get("/open-tabs/active-sessions");
      expect(sessions).toContainEqual(
        expect.objectContaining({
          hostId: host.id,
          hostName: expect.any(String),
          tabInstanceId: "e2e",
          isConnected: true,
          createdAt: expect.any(Number),
        }),
      );
      socket.send({ type: "disconnect" });
      await socket.close();
      await expect
        .poll(() => user().get("/open-tabs/active-sessions"))
        .toEqual([]);
    });
  });

  it("comes back to its session after the app lost the connection", async () => {
    const host = await sshHost();
    await leavesNothingOpen(async () => {
      const first = await openTerminal(user(), host);
      const { sessionId } = await first.next("sessionCreated");
      first.send({ type: "input", data: "echo kept-$((1+1))\r" });
      await first.until("output", () => first.text.includes("kept-2"));
      first.ws.terminate();

      const second = await Socket.open(PATH, user().token);
      second.send({
        type: "attachSession",
        data: { sessionId, cols: 80, rows: 24 },
      });
      expect((await second.next("sessionAttached")).sessionId).toBe(sessionId);
      await second.until("replay", () => second.text.includes("kept-2"));
      second.send({ type: "disconnect" });
      await second.close();
    });
  });

  it("says a session is gone, and a host is not yours", async () => {
    const socket = await Socket.open(PATH, user().token);
    socket.send({
      type: "attachSession",
      data: { sessionId: "no-such-session", cols: 80, rows: 24 },
    });
    await socket.next("sessionExpired");
    socket.send({
      type: "connectToHost",
      data: { cols: 80, rows: 24, hostConfig: { id: 999999, ip: "127.0.0.1" } },
    });
    expect((await socket.next("error")).message).toEqual(expect.any(String));
    await socket.close();
  });

  it("closes a socket without a login", async () => {
    const socket = await Socket.open(PATH, null).catch(() => null);
    if (socket)
      await expect
        .poll(() => socket.closed?.code, { timeout: 10_000 })
        .toBe(1008);
  });

  it("really ran on the test host", async () => {
    expect(await onHost("echo here")).toBe("here");
  });
});
