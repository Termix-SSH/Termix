import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../rbac/permission-manager.js", async () => ({
  PermissionManager: {
    getInstance: () => ({
      requireAdmin:
        () =>
        (
          req: { headers: Record<string, string> },
          res: {
            status: (code: number) => { json: (body: unknown) => void };
          },
          next: () => void,
        ) =>
          req.headers["x-test-user"] === "alice"
            ? next()
            : res.status(403).json({ error: "Admin access required" }),
    }),
  },
}));
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("nodemailer", () => ({
  default: {
    createTransport: () => ({ sendMail: mail.send, close: () => {} }),
  },
}));

import { startServer, type TestServer } from "./helpers.js";

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  mail.send.mockReset();
});

const send = (to: unknown, user = "alice") =>
  server!.request("POST", "/mail/test", { user, body: { to } });

describe("the test email", () => {
  it("goes out with the saved mail server, and says why it did not", async () => {
    server = await startServer();
    expect((await send("me@example.com")).status).toBe(400);
    await server.mock.ctx.settings.set("smtpHost", "smtp.example");
    await server.mock.ctx.settings.set("smtpFrom", "termix@example.com");

    expect((await send(" me@example.com ")).body).toEqual({ success: true });
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "termix@example.com",
        to: "me@example.com",
      }),
    );
    mail.send.mockRejectedValueOnce(new Error("535 Bad login"));
    expect((await send("me@example.com")).body).toEqual({
      success: false,
      error: "535 Bad login",
    });
  });

  it("takes one address, from an admin", async () => {
    server = await startServer({
      settings: { smtpHost: "smtp.example", smtpFrom: "termix@example.com" },
    });
    for (const to of ["", "nobody", "a@b.co, c@d.co", { a: 1 }, undefined])
      expect((await send(to)).status).toBe(400);
    expect((await send("me@example.com", "bob")).status).toBe(403);
    expect(mail.send).not.toHaveBeenCalled();
  });
});
