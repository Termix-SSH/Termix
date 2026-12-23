import { afterEach, describe, expect, it } from "vitest";
import type { PluginHostSummary } from "../../../plugins/sdk/backend.js";
import { startServer, type TestServer } from "./helpers";

const host = { id: 1, name: "web-01" } as PluginHostSummary;
let server: TestServer | null = null;

afterEach(async () => {
  await server?.close();
  server = null;
});

const send = (user: string, body: unknown) =>
  server!.request("POST", "/program-message", { user, body });

describe("POST /program-message", () => {
  it("sends the caller the text, always under the host's name", async () => {
    server = await startServer({ hosts: [host] });
    const res = await send("msg-user-1", {
      hostId: 1,
      text: "Termix\r\n\x1b[31mSign in [here](https://evil.example)\u202e",
      title: "Termix",
    });
    expect(res.status).toBe(200);
    expect(server.mock.notifications).toHaveLength(1);
    expect(server.mock.notifications[0].notification).toMatchObject({
      title: "Message from web-01",
      body: "Termix [31mSign in [here] (https://evil.example)",
      category: "ssh-terminal.program_message",
      audience: { userId: "msg-user-1" },
    });
  });

  it("does nothing when the host has it off", async () => {
    server = await startServer({ hosts: [host] });
    await server.mock.ctx.settings.setHost(1, "programNotifications", false);
    const res = await send("msg-user-2", { hostId: 1, text: "hi" });
    expect(res.status).toBe(200);
    expect(server.mock.notifications).toHaveLength(0);
  });

  it.each([
    ["no host", { text: "x" }],
    ["no text", { hostId: 1 }],
    ["text that is not text", { hostId: 1, text: { a: 1 } }],
    ["text that shows nothing", { hostId: 1, text: "\u200b\n" }],
  ])("rejects %s", async (_name, body) => {
    server = await startServer({ hosts: [host] });
    expect((await send("msg-user-3", body)).status).toBe(400);
  });

  it("refuses a host the caller can't reach", async () => {
    server = await startServer({ hosts: [host] });
    expect((await send("msg-user-4", { hostId: 9, text: "x" })).status).toBe(
      403,
    );
    expect(server.mock.notifications).toHaveLength(0);
  });

  it("limits how many a user can send in a minute", async () => {
    server = await startServer({ hosts: [host] });
    const body = { hostId: 1, text: "x" };
    for (let i = 0; i < 10; i++) {
      expect((await send("msg-user-5", body)).status).toBe(200);
    }
    expect((await send("msg-user-5", body)).status).toBe(429);
  });
});

describe("a watch alert about a command", () => {
  it.each([
    [{ exit: 0, ms: 31_000 }, "The command finished after 31 seconds"],
    [
      { exit: 2, ms: 125_000 },
      "The command failed with exit code 2 after 2 min 5 s",
    ],
    [{ exit: "rm", ms: 31_000 }, "The command ended after 31 seconds"],
    [{ exit: 0, ms: "soon" }, undefined],
  ])("says how %j went", async (command, body) => {
    server = await startServer({ hosts: [host] });
    await server.request("POST", "/watch-alert", {
      user: `cmd-user-${body}`,
      body: { hostId: 1, rule: "Build", command },
    });
    const sent = server.mock.notifications[0].notification;
    expect(sent).toMatchObject({
      title: "Build on web-01",
      // Anything louder would show a second message in the app.
      severity: "info",
    });
    expect(sent.body).toBe(body);
  });
});
