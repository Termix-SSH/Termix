import { describe, expect, it, vi } from "vitest";
import {
  deviceKey,
  noteLogin,
} from "../../../features/login-security/new-device.js";

const laptop = {
  username: "alice",
  ipAddress: "10.0.0.1",
  deviceType: "web",
  deviceInfo: "Firefox 120 on Linux",
};
const phone = { ...laptop, deviceType: "mobile", deviceInfo: "Termix iOS" };

function fake(wanted?: boolean) {
  const kv = new Map<string, unknown>();
  const send = vi.fn(async () => ({
    recipients: 1,
    delivered: 1,
    failures: [],
  }));
  const ctx = {
    kv: {
      get: async (key: string) => kv.get(key) ?? null,
      set: vi.fn(async (key: string, value: unknown) => {
        kv.set(key, structuredClone(value));
      }),
    },
    settings: { getUser: async () => wanted },
    notify: { send },
  };
  return { ctx: ctx as never, kv, send, set: ctx.kv.set };
}

describe("new device notices", () => {
  it("keys a device by its type and software, not its address", () => {
    expect(deviceKey(laptop)).toBe(
      deviceKey({ ...laptop, ipAddress: "192.0.2.1" }),
    );
    expect(deviceKey(laptop)).not.toBe(deviceKey(phone));
  });

  it("only records the first device, then tells about a new one", async () => {
    const { ctx, send } = fake();
    expect(await noteLogin(ctx, "u1", laptop)).toBe("first");
    expect(await noteLogin(ctx, "u1", laptop)).toBe("known");
    expect(send).not.toHaveBeenCalled();
    expect(await noteLogin(ctx, "u1", phone)).toBe("new");
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "warning",
        body: expect.stringContaining("Termix iOS, address 10.0.0.1"),
      }),
    );
  });

  it("keeps each user's devices apart", async () => {
    const { ctx, send } = fake();
    await noteLogin(ctx, "u1", laptop);
    expect(await noteLogin(ctx, "u2", phone)).toBe("first");
    expect(send).not.toHaveBeenCalled();
  });

  it("stays quiet for a person who turned it off", async () => {
    const { ctx, send } = fake(false);
    await noteLogin(ctx, "u1", laptop);
    expect(await noteLogin(ctx, "u1", phone)).toBe("new");
    expect(send).not.toHaveBeenCalled();
  });

  it("writes a known device's last seen time at most once an hour", async () => {
    const { ctx, set } = fake();
    const start = new Date("2026-12-21T10:00:00Z");
    const after = (minutes: number) =>
      new Date(start.getTime() + minutes * 60_000);
    await noteLogin(ctx, "u1", laptop, start);
    await noteLogin(ctx, "u1", laptop, after(30));
    expect(set).toHaveBeenCalledTimes(1);
    await noteLogin(ctx, "u1", laptop, after(61));
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("remembers the 30 devices used last", async () => {
    const { ctx, kv } = fake();
    for (let i = 0; i < 35; i++) {
      await noteLogin(
        ctx,
        "u1",
        { ...laptop, deviceInfo: `Browser ${i}` },
        new Date(Date.UTC(2026, 0, 1, 0, i)),
      );
    }
    expect(kv.get("devices:u1")).toHaveLength(30);
    expect(
      await noteLogin(ctx, "u1", { ...laptop, deviceInfo: "Browser 34" }),
    ).toBe("known");
    expect(
      await noteLogin(ctx, "u1", { ...laptop, deviceInfo: "Browser 0" }),
    ).toBe("new");
  });
});
