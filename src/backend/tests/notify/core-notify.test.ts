import { beforeEach, describe, expect, it, vi } from "vitest";

const hub = vi.hoisted(() => ({
  value: null as null | { deliver: ReturnType<typeof vi.fn> },
}));
const resolveAudience = vi.hoisted(() => vi.fn(async () => ["u1", "u2"]));

vi.mock("../../plugins/notify-hub.js", () => ({
  activeNotifyHub: async () => hub.value,
}));
vi.mock("../../plugins/ctx-notify.js", () => ({ resolveAudience }));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserPreferenceRepository: () => ({
    findByUserId: async (userId: string) =>
      userId === "u1"
        ? { dateFormat: '{"hour":"24","order":"ymd","zone":"Asia/Tokyo"}' }
        : null,
  }),
}));

const { sendCoreAlert, CORE_ALERT_SOURCE } =
  await import("../../notify/core-notify.js");

beforeEach(() => {
  hub.value = { deliver: vi.fn(async () => ({ recipients: 2 })) };
  resolveAudience.mockClear();
});

describe("core alerts", () => {
  it("hands the alert to the hub as coming from Termix", async () => {
    await expect(
      sendCoreAlert({ title: "t", audience: "admins" }),
    ).resolves.toBe(2);
    expect(hub.value!.deliver).toHaveBeenCalledWith({
      source: CORE_ALERT_SOURCE,
      recipients: ["u1", "u2"],
      notification: { title: "t", audience: "admins" },
    });
  });

  it("is a no-op with no hub, and never throws", async () => {
    hub.value = null;
    await expect(
      sendCoreAlert({ title: "t", audience: "admins" }),
    ).resolves.toBe(0);

    hub.value = { deliver: vi.fn(async () => Promise.reject(new Error("x"))) };
    await expect(
      sendCoreAlert({ title: "t", audience: "admins" }),
    ).resolves.toBe(0);
  });

  it("still tells the others when one person's alert fails", async () => {
    hub.value = {
      deliver: vi.fn(async ({ recipients }: { recipients: string[] }) => {
        if (recipients[0] === "u1") throw new Error("x");
      }),
    };
    await expect(
      sendCoreAlert({ title: "t", audience: "admins", body: () => "b" }),
    ).resolves.toBe(1);
    expect(hub.value.deliver).toHaveBeenCalledTimes(2);
  });

  it("writes a dated body in each person's own format and zone", async () => {
    const at = new Date("2026-03-04T15:06:00Z");
    await sendCoreAlert({
      title: "t",
      audience: "admins",
      body: (time) => `At ${time(at)}.`,
    });
    const bodies = hub.value!.deliver.mock.calls.map(([sent]) => [
      sent.recipients,
      sent.notification.body,
    ]);
    expect(bodies).toEqual([
      [["u1"], "At 2026 Mar 5, 00:06 GMT+9."],
      [["u2"], "At Mar 4, 2026, 3:06 PM UTC."],
    ]);
  });
});
