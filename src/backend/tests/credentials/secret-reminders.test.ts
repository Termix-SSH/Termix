import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  send: vi.fn(async (_alert: Record<string, unknown>) => 1),
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentCredentialRepository: () => ({
    listWithReminders: async () => m.rows,
    markReminderSent: async (id: number, sentAt: string) => {
      const row = m.rows.find((item) => item.id === id)!;
      row.secretReminderSentAt = sentAt;
    },
  }),
}));
vi.mock("../../notify/core-notify.js", () => ({ sendCoreAlert: m.send }));
vi.mock("../../schedule/timers.js", () => ({ coreTimers: { every: vi.fn() } }));

const { sendDueSecretReminders, startSecretReminders } =
  await import("../../credentials/secret-reminders.js");
const { coreTimers } = await import("../../schedule/timers.js");

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000);

beforeEach(() => {
  m.send.mockClear();
  m.rows = [
    {
      id: 1,
      userId: "u1",
      name: "root",
      secretReminder: "90",
      secretChangedAt: day(0).toISOString(),
    },
  ];
});

describe("sendDueSecretReminders", () => {
  it("says nothing before the date", async () => {
    await sendDueSecretReminders(day(89));
    expect(m.send).not.toHaveBeenCalled();
  });

  it("sends one alert to the owner, then one a month", async () => {
    await sendDueSecretReminders(day(91));
    await sendDueSecretReminders(day(92));
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(m.send.mock.calls[0][0]).toMatchObject({
      audience: { userId: "u1" },
      link: { tab: "credentials" },
      category: "termix.credential_due",
    });
    await sendDueSecretReminders(day(122));
    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it("tries again when nobody got the alert", async () => {
    m.send.mockResolvedValueOnce(0);
    await sendDueSecretReminders(day(91));
    await sendDueSecretReminders(day(91));
    await sendDueSecretReminders(day(92));
    expect(m.send).toHaveBeenCalledTimes(2);
  });

  it("leaves certificate logins to their own end date", async () => {
    m.rows[0].certPublicKey = "cert";
    await sendDueSecretReminders(day(400));
    expect(m.send).not.toHaveBeenCalled();
  });

  it("runs on a timer", () => {
    startSecretReminders();
    expect(coreTimers.every).toHaveBeenCalled();
  });
});
