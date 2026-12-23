/** Core's own email goes through the SMTP server from the alerts settings. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { mailReady, sendServerMail, serveMail } from "../../notify/mail.js";
import { startServer, type TestServer } from "../features/alerts/helpers.js";

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("nodemailer", () => ({
  default: {
    createTransport: (options: Record<string, unknown>) => ({
      sendMail: async (mail: Record<string, unknown>) => {
        sent.push({ ...mail, host: options.host });
      },
      close: () => {},
    }),
  },
}));

let harness: TestServer | null = null;
afterEach(async () => {
  await harness?.close();
  harness = null;
  sent.length = 0;
});

describe("core email", () => {
  it("is not ready without a mailer or an SMTP server", async () => {
    expect(await mailReady()).toBe(false);
    await expect(sendServerMail("a@test.lan", "s", "t")).rejects.toThrow();
    harness = await startServer();
    expect(await mailReady()).toBe(false);
    await expect(sendServerMail("a@test.lan", "s", "t")).rejects.toThrow();
  });

  it("sends through the server the admin set up", async () => {
    harness = await startServer({
      settings: { smtpHost: "mail.test.lan", smtpFrom: "termix@test.lan" },
    });
    expect(await mailReady()).toBe(true);
    await sendServerMail("a@test.lan", "Hello", "Text");
    expect(sent).toEqual([
      {
        host: "mail.test.lan",
        from: "termix@test.lan",
        to: "a@test.lan",
        subject: "Hello",
        text: "Text",
      },
    ]);
  });

  it("counts a mailer that fails as not ready", async () => {
    const stop = serveMail({
      ready: () => Promise.reject(new Error("locked")),
      send: async () => {},
    });
    expect(await mailReady()).toBe(false);
    stop();
  });
});
